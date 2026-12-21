import { useCallback, useMemo, useState } from 'react';
import { Image as ImageIcon, Layers, Link2, Link2Off, Palette, Plus, Trash2, Upload } from 'lucide-react';
import {
  SHADER_KINDS, TEXTURE_SLOTS,
  type ModelDocument, type ModelEdit, type ModelMaterial, type ShaderKind, type TextureSlot,
} from '../../../../src/api/modelStudio';
import { shaderLabel } from './materials';

/**
 * The texture and shader managers, and the material that joins them.
 *
 * Three lists in one surface because they are one decision. A generated asset arrives as maps
 * with no material and a material with no shader worth the name, and the work of making it look
 * right is moving between the three — bind this map, switch that shader, pull the roughness down.
 * Separating them into tabs would make the common operation a navigation problem.
 *
 * The slot discipline is strict on purpose: a texture may only be bound to the channel it was
 * created for. A roughness map in the base-colour slot is legal in glTF, looks like a grey model,
 * and is almost never what anyone meant — so the manager refuses it and offers to change the
 * texture's own slot instead, which is the edit that was actually intended.
 */

interface Props {
  document: ModelDocument;
  resolveAsset(assetId: string): string | null;
  onEdit(edits: ModelEdit[]): void;
  onImportTexture(slot: TextureSlot, size: { width: number; height: number }): void;
  busy: boolean;
}

const SLOT_LABEL: Record<TextureSlot, string> = {
  baseColor: 'Base colour', normal: 'Normal', roughness: 'Roughness', metallic: 'Metallic',
  ao: 'Ambient occlusion', emissive: 'Emissive', height: 'Height', opacity: 'Opacity',
};

function Slider({
  label, value, min, max, step, onChange, disabled,
}: { label: string; value: number; min: number; max: number; step: number; onChange(next: number): void; disabled: boolean }) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-neutral-400">
      <span className="w-20 shrink-0">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1 flex-1 accent-sky-500"
      />
      <span className="w-9 shrink-0 text-right tabular-nums text-neutral-300">{value.toFixed(2)}</span>
    </label>
  );
}

export function SurfaceManager({ document: model, resolveAsset, onEdit, onImportTexture, busy }: Props) {
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(model.materials[0]?.id ?? null);
  const [importSlot, setImportSlot] = useState<TextureSlot>('baseColor');
  const [refusal, setRefusal] = useState<string | null>(null);

  const material = useMemo<ModelMaterial | null>(
    () => model.materials.find((entry) => entry.id === selectedMaterialId) ?? model.materials[0] ?? null,
    [model.materials, selectedMaterialId],
  );

  const patch = useCallback((changes: Partial<Omit<ModelMaterial, 'id'>>) => {
    if (!material) return;
    onEdit([{ op: 'update-material', materialId: material.id, patch: changes }]);
  }, [material, onEdit]);

  const bind = useCallback((slot: TextureSlot, textureId: string | null) => {
    if (!material) return;
    setRefusal(null);
    if (textureId) {
      const texture = model.textures.find((entry) => entry.id === textureId);
      if (texture && texture.slot !== slot) {
        setRefusal(`“${texture.name}” is a ${SLOT_LABEL[texture.slot].toLowerCase()} map. Change its channel below if that is wrong, rather than binding it here.`);
        return;
      }
    }
    onEdit([{ op: 'bind-texture', materialId: material.id, slot, textureId }]);
  }, [material, model.textures, onEdit]);

  const addShader = useCallback((kind: ShaderKind) => {
    const id = `shader-${kind}-${Date.now().toString(36)}`;
    onEdit([{
      op: 'add-shader',
      shader: {
        id,
        name: shaderLabel(kind),
        kind,
        doubleSided: false,
        transparent: false,
        wireframe: false,
        uniforms: {},
        // A new custom shader starts empty rather than with a template. It is drawn as standard
        // PBR until it has a fragment source, which is a better state to write one from than a
        // black model and a syntax error.
        vertexSource: kind === 'custom' ? '' : null,
        fragmentSource: kind === 'custom' ? '' : null,
        note: '',
      },
    }]);
  }, [onEdit]);

  const usage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const mesh of model.meshes) {
      if (!mesh.materialId) continue;
      counts.set(mesh.materialId, (counts.get(mesh.materialId) ?? 0) + 1);
    }
    return counts;
  }, [model.meshes]);

  return (
    <div className="flex flex-col gap-3 p-2 text-xs">
      {refusal && (
        <p className="rounded border border-amber-900/60 bg-amber-950/30 p-1.5 text-[11px] leading-relaxed text-amber-200">
          {refusal}
          <button type="button" className="ml-1.5 underline" onClick={() => setRefusal(null)}>Dismiss</button>
        </p>
      )}

      {/* Materials */}
      <section>
        <header className="mb-1 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-medium text-neutral-300"><Palette size={12} /> Materials</h3>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const id = `material-${Date.now().toString(36)}`;
              onEdit([{
                op: 'add-material',
                material: {
                  id, name: `Material ${model.materials.length + 1}`,
                  shaderId: model.shaders[0]?.id ?? 'shader-standard',
                  baseColor: '#cccccc', metallic: 0, roughness: 0.65,
                  emissive: '#000000', emissiveIntensity: 0, opacity: 1,
                  normalScale: 1, aoIntensity: 1, maps: {},
                },
              }]);
              setSelectedMaterialId(id);
            }}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
          >
            <Plus size={11} /> New
          </button>
        </header>
        <div className="flex flex-wrap gap-1">
          {model.materials.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSelectedMaterialId(entry.id)}
              className={`flex items-center gap-1.5 rounded border px-1.5 py-1 text-[11px] ${
                entry.id === material?.id
                  ? 'border-sky-600 bg-sky-950/40 text-sky-100'
                  : 'border-neutral-800 bg-neutral-900/50 text-neutral-300 hover:border-neutral-700'
              }`}
            >
              <span className="h-3 w-3 shrink-0 rounded-sm border border-neutral-700" style={{ background: entry.baseColor }} />
              <span className="max-w-[9rem] truncate">{entry.name}</span>
              <span className="text-[10px] text-neutral-500">{usage.get(entry.id) ?? 0}</span>
            </button>
          ))}
        </div>
      </section>

      {material && (
        <section className="rounded border border-neutral-800 bg-neutral-900/40 p-2">
          <div className="mb-2 flex items-center gap-2">
            <input
              value={material.name}
              disabled={busy}
              onChange={(event) => patch({ name: event.target.value.slice(0, 120) || 'Material' })}
              className="min-w-0 flex-1 rounded bg-neutral-950/60 px-1.5 py-1 text-[11px] text-neutral-100 outline-none focus:ring-1 focus:ring-sky-600"
            />
            {model.materials.length > 1 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onEdit([{ op: 'remove-material', materialId: material.id }])}
                className="rounded p-1 text-neutral-500 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-40"
                title="Remove this material"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>

          {/* The shader applied to this material */}
          <label className="mb-2 flex items-center gap-2 text-[11px] text-neutral-400">
            <span className="w-20 shrink-0">Shader</span>
            <select
              value={material.shaderId}
              disabled={busy}
              onChange={(event) => onEdit([{ op: 'apply-shader', materialId: material.id, shaderId: event.target.value }])}
              className="min-w-0 flex-1 rounded bg-neutral-950/60 px-1.5 py-1 text-[11px] text-neutral-100 outline-none focus:ring-1 focus:ring-sky-600"
            >
              {model.shaders.map((shader) => (
                <option key={shader.id} value={shader.id}>{shader.name} — {shaderLabel(shader)}</option>
              ))}
            </select>
          </label>

          <div className="mb-2 flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
              <span>Base</span>
              <input
                type="color"
                value={material.baseColor}
                disabled={busy}
                onChange={(event) => patch({ baseColor: event.target.value })}
                className="h-5 w-8 cursor-pointer rounded border border-neutral-700 bg-transparent"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-neutral-400">
              <span>Emissive</span>
              <input
                type="color"
                value={material.emissive}
                disabled={busy}
                onChange={(event) => patch({ emissive: event.target.value })}
                className="h-5 w-8 cursor-pointer rounded border border-neutral-700 bg-transparent"
              />
            </label>
          </div>

          <div className="space-y-1">
            <Slider label="Metallic" value={material.metallic} min={0} max={1} step={0.01} disabled={busy} onChange={(metallic) => patch({ metallic })} />
            <Slider label="Roughness" value={material.roughness} min={0} max={1} step={0.01} disabled={busy} onChange={(roughness) => patch({ roughness })} />
            <Slider label="Opacity" value={material.opacity} min={0} max={1} step={0.01} disabled={busy} onChange={(opacity) => patch({ opacity })} />
            <Slider label="Normal" value={material.normalScale} min={-4} max={4} step={0.05} disabled={busy} onChange={(normalScale) => patch({ normalScale })} />
            <Slider label="AO" value={material.aoIntensity} min={0} max={4} step={0.05} disabled={busy} onChange={(aoIntensity) => patch({ aoIntensity })} />
            <Slider label="Emission" value={material.emissiveIntensity} min={0} max={16} step={0.1} disabled={busy} onChange={(emissiveIntensity) => patch({ emissiveIntensity })} />
          </div>

          {/* Map bindings */}
          <div className="mt-2 border-t border-neutral-800 pt-2">
            <h4 className="mb-1 text-[11px] font-medium text-neutral-400">Maps</h4>
            <div className="space-y-1">
              {TEXTURE_SLOTS.map((slot) => {
                const boundId = material.maps[slot];
                const bound = boundId ? model.textures.find((entry) => entry.id === boundId) : undefined;
                const candidates = model.textures.filter((entry) => entry.slot === slot);
                return (
                  <div key={slot} className="flex items-center gap-1.5">
                    <span className="w-20 shrink-0 text-[11px] text-neutral-500">{SLOT_LABEL[slot]}</span>
                    <select
                      value={boundId ?? ''}
                      disabled={busy || (!candidates.length && !boundId)}
                      onChange={(event) => bind(slot, event.target.value || null)}
                      className="min-w-0 flex-1 rounded bg-neutral-950/60 px-1.5 py-0.5 text-[11px] text-neutral-200 outline-none focus:ring-1 focus:ring-sky-600 disabled:text-neutral-600"
                    >
                      <option value="">{candidates.length ? '— none —' : '— no map of this kind —'}</option>
                      {candidates.map((entry) => (
                        <option key={entry.id} value={entry.id}>{entry.name} ({entry.width}×{entry.height})</option>
                      ))}
                    </select>
                    {bound ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => bind(slot, null)}
                        className="rounded p-0.5 text-sky-400 hover:bg-neutral-800"
                        title="Unbind"
                      >
                        <Link2 size={11} />
                      </button>
                    ) : (
                      <Link2Off size={11} className="shrink-0 text-neutral-700" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Textures */}
      <section>
        <header className="mb-1 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 font-medium text-neutral-300"><ImageIcon size={12} /> Textures</h3>
          <div className="flex items-center gap-1">
            <select
              value={importSlot}
              disabled={busy}
              onChange={(event) => setImportSlot(event.target.value as TextureSlot)}
              className="rounded bg-neutral-950/60 px-1 py-0.5 text-[11px] text-neutral-300 outline-none"
            >
              {TEXTURE_SLOTS.map((slot) => <option key={slot} value={slot}>{SLOT_LABEL[slot]}</option>)}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={() => onImportTexture(importSlot, { width: 0, height: 0 })}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
            >
              <Upload size={11} /> Import
            </button>
          </div>
        </header>
        {model.textures.length === 0 ? (
          <p className="text-[11px] text-neutral-500">
            No maps yet. Import one, or run a texture pass over a mesh.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-1.5">
            {model.textures.map((texture) => {
              const url = resolveAsset(texture.assetId);
              return (
                <li key={texture.id} className="group relative overflow-hidden rounded border border-neutral-800 bg-neutral-900/50">
                  <div className="flex h-16 items-center justify-center bg-neutral-950/60">
                    {url
                      ? <img src={url} alt={texture.name} className="h-full w-full object-cover" loading="lazy" />
                      : <span className="text-[10px] text-neutral-600">unavailable</span>}
                  </div>
                  <div className="p-1">
                    <div className="truncate text-[11px] text-neutral-200" title={texture.name}>{texture.name}</div>
                    <div className="flex items-center justify-between text-[10px] text-neutral-500">
                      <select
                        value={texture.slot}
                        disabled={busy}
                        onChange={(event) => onEdit([{ op: 'update-texture', textureId: texture.id, patch: { slot: event.target.value as TextureSlot } }])}
                        className="min-w-0 flex-1 bg-transparent text-[10px] text-neutral-400 outline-none"
                        title="Which channel this map is"
                      >
                        {TEXTURE_SLOTS.map((slot) => <option key={slot} value={slot}>{SLOT_LABEL[slot]}</option>)}
                      </select>
                      <span className="shrink-0 tabular-nums">{texture.width}×{texture.height}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEdit([{ op: 'remove-texture', textureId: texture.id }])}
                    className="absolute right-1 top-1 rounded bg-black/70 p-0.5 text-neutral-400 opacity-0 transition group-hover:opacity-100 hover:text-red-300"
                    title="Remove this texture and unbind it everywhere"
                  >
                    <Trash2 size={11} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Shaders */}
      <section>
        <header className="mb-1 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 font-medium text-neutral-300"><Layers size={12} /> Shaders</h3>
          <select
            value=""
            disabled={busy}
            onChange={(event) => { if (event.target.value) addShader(event.target.value as ShaderKind); }}
            className="rounded bg-neutral-950/60 px-1 py-0.5 text-[11px] text-neutral-400 outline-none"
          >
            <option value="">+ Add a shader…</option>
            {SHADER_KINDS.map((kind) => <option key={kind} value={kind}>{shaderLabel(kind)}</option>)}
          </select>
        </header>
        <ul className="space-y-1">
          {model.shaders.map((shader) => {
            const used = model.materials.filter((entry) => entry.shaderId === shader.id).length;
            return (
              <li key={shader.id} className="rounded border border-neutral-800 bg-neutral-900/40 p-1.5">
                <div className="flex items-center gap-1.5">
                  <input
                    value={shader.name}
                    disabled={busy}
                    onChange={(event) => onEdit([{ op: 'update-shader', shaderId: shader.id, patch: { name: event.target.value.slice(0, 120) || 'Shader' } }])}
                    className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-[11px] text-neutral-100 outline-none focus:bg-neutral-950/60 focus:ring-1 focus:ring-sky-600"
                  />
                  <span className="shrink-0 text-[10px] text-neutral-500">{shaderLabel(shader)}</span>
                  <span className="shrink-0 text-[10px] text-neutral-600" title="Materials using it">{used}</span>
                  {model.shaders.length > 1 && (
                    <button
                      type="button"
                      disabled={busy || used > 0}
                      onClick={() => onEdit([{ op: 'remove-shader', shaderId: shader.id }])}
                      className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-30"
                      title={used > 0 ? 'Still used by a material' : 'Remove this shader'}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-neutral-400">
                  {(['doubleSided', 'transparent', 'wireframe'] as const).map((toggle) => (
                    <label key={toggle} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={shader[toggle]}
                        disabled={busy}
                        onChange={(event) => onEdit([{ op: 'update-shader', shaderId: shader.id, patch: { [toggle]: event.target.checked } }])}
                      />
                      {toggle === 'doubleSided' ? 'two-sided' : toggle}
                    </label>
                  ))}
                </div>
                {shader.kind === 'custom' && (
                  <textarea
                    value={shader.fragmentSource ?? ''}
                    disabled={busy}
                    placeholder="Fragment shader source. Drawn as standard PBR until this has something in it."
                    spellCheck={false}
                    rows={4}
                    onChange={(event) => onEdit([{ op: 'update-shader', shaderId: shader.id, patch: { fragmentSource: event.target.value } }])}
                    className="mt-1 w-full resize-y rounded bg-neutral-950/70 p-1.5 font-mono text-[10px] leading-snug text-neutral-200 outline-none focus:ring-1 focus:ring-sky-600"
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

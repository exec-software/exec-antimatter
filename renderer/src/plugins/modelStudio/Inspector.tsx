import { useCallback, useMemo, useState } from 'react';
import {
  Check, Crosshair, Download, Eye, EyeOff, Loader2, Lock, MessageSquarePlus, Sparkles, Trash2, Unlock, Upload, X,
} from 'lucide-react';
import type { ModelGenerationJob, ModelGenerationState } from '../../../../src/api/modelGeneration';
import {
  modelStatistics,
  type ModelDocument, type ModelEdit, type ModelNote, type ModelStatistics, type Vec3,
} from '../../../../src/api/modelStudio';

/**
 * The lists beside the viewport: what is in the model, what it measures, and what is wrong with it.
 *
 * The statistics strip is the part that earns its place. Everything else here could be inferred by
 * opening the file in another tool; "this bake came back with no UVs and three unbound maps" is
 * the thing that decides whether the asset is usable, and it is invisible until someone counts.
 * So it is always on screen, above the lists, rather than behind a tab.
 */

const number = (value: number): string => value.toLocaleString();

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] uppercase tracking-wide text-neutral-500">{label}</span>
      <span className={`tabular-nums ${warn ? 'text-amber-300' : 'text-neutral-200'}`}>{value}</span>
    </div>
  );
}

export function StatisticsStrip({ document: model, warnings }: { document: ModelDocument; warnings: string[] }) {
  const stats: ModelStatistics = useMemo(() => modelStatistics(model), [model]);
  const size = stats.bounds
    ? `${(stats.bounds.max.x - stats.bounds.min.x).toFixed(2)} × ${(stats.bounds.max.y - stats.bounds.min.y).toFixed(2)} × ${(stats.bounds.max.z - stats.bounds.min.z).toFixed(2)}`
    : '—';
  const problems = [
    stats.meshesWithoutUvs > 0 && `${stats.meshesWithoutUvs} ${stats.meshesWithoutUvs === 1 ? 'mesh has' : 'meshes have'} no UVs, so nothing can be textured onto ${stats.meshesWithoutUvs === 1 ? 'it' : 'them'}.`,
    stats.meshesWithoutNormals > 0 && `${stats.meshesWithoutNormals} ${stats.meshesWithoutNormals === 1 ? 'mesh has' : 'meshes have'} no normals and will shade flat.`,
    stats.missingMaps > 0 && `${stats.missingMaps} standard ${stats.missingMaps === 1 ? 'channel is' : 'channels are'} unbound on the materials in use — often a texture pass that did not run.`,
    ...warnings,
  ].filter((entry): entry is string => Boolean(entry));

  return (
    <div className="border-b border-neutral-800 bg-neutral-900/40 px-2 py-1.5 text-xs">
      <div className="grid grid-cols-4 gap-x-3 gap-y-1.5">
        <Stat label="Triangles" value={number(stats.triangles)} />
        <Stat label="Vertices" value={number(stats.vertices)} />
        <Stat label="Meshes" value={`${stats.visibleMeshes}/${stats.meshes}`} />
        <Stat label="Parts" value={number(stats.submeshes)} />
        <Stat label="Materials" value={number(stats.materials)} />
        <Stat label="Maps" value={`${stats.textures}${stats.textureMegapixels ? ` · ${stats.textureMegapixels} MP` : ''}`} />
        <Stat label="Shaders" value={number(stats.shaders)} />
        <Stat label={`Size (${model.unit === 'meter' ? 'm' : 'cm'})`} value={size} />
      </div>
      {problems.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 border-t border-neutral-800 pt-1.5">
          {problems.slice(0, 4).map((problem) => (
            <li key={problem} className="text-[11px] leading-snug text-amber-300/90">{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- meshes

interface MeshListProps {
  document: ModelDocument;
  selectedMeshId: string | null;
  onSelect(meshId: string | null): void;
  onFrame(meshId: string): void;
  onEdit(edits: ModelEdit[]): void;
  onImportMesh(): void;
  onExportMesh(meshId: string): void;
  onTexture(meshId: string): void;
  textureReady: boolean;
  busy: boolean;
}

const AXES = ['x', 'y', 'z'] as const;

export function MeshList({
  document: model, selectedMeshId, onSelect, onFrame, onEdit, onImportMesh, onExportMesh, onTexture, textureReady, busy,
}: MeshListProps) {
  const selected = model.meshes.find((mesh) => mesh.id === selectedMeshId) ?? null;

  const transform = useCallback((field: 'position' | 'rotation' | 'scale', axis: 'x' | 'y' | 'z', value: number) => {
    if (!selected) return;
    onEdit([{ op: 'update-mesh', meshId: selected.id, patch: { [field]: { ...selected[field], [axis]: value } } }]);
  }, [selected, onEdit]);

  return (
    <div className="flex flex-col gap-2 p-2 text-xs">
      <header className="flex items-center justify-between">
        <h3 className="font-medium text-neutral-300">Meshes</h3>
        <button
          type="button"
          disabled={busy}
          onClick={onImportMesh}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
        >
          <Upload size={11} /> Import
        </button>
      </header>

      {model.meshes.length === 0 ? (
        <p className="text-[11px] text-neutral-500">Nothing yet. Import a .glb, .gltf, .obj, .stl or .ply, or generate one.</p>
      ) : (
        <ul className="space-y-0.5">
          {model.meshes.map((mesh) => (
            <li
              key={mesh.id}
              className={`flex items-center gap-1 rounded px-1.5 py-1 ${
                mesh.id === selectedMeshId ? 'bg-sky-950/40 ring-1 ring-sky-800' : 'hover:bg-neutral-800/60'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(mesh.id === selectedMeshId ? null : mesh.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="truncate text-[11px] text-neutral-100" title={mesh.name}>{mesh.name}</div>
                <div className="flex gap-2 text-[10px] tabular-nums text-neutral-500">
                  <span>{number(mesh.stats.triangles)} tris</span>
                  {mesh.stats.uvSets === 0 && <span className="text-amber-400">no UVs</span>}
                  {mesh.stats.hasSkin && <span>skinned</span>}
                  {mesh.source?.kind === 'generated' && <span className="text-sky-400">generated</span>}
                </div>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onEdit([{ op: 'update-mesh', meshId: mesh.id, patch: { visible: !mesh.visible } }])}
                className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
                title={mesh.visible ? 'Hide' : 'Show'}
              >
                {mesh.visible ? <Eye size={11} /> : <EyeOff size={11} />}
              </button>
              <button
                type="button"
                onClick={() => onFrame(mesh.id)}
                className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
                title="Frame it"
              >
                <Crosshair size={11} />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onEdit([{ op: 'update-mesh', meshId: mesh.id, patch: { locked: !mesh.locked } }])}
                className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
                title={mesh.locked ? 'Unlock' : 'Lock — stops edits from the panel and from Atoma'}
              >
                {mesh.locked ? <Lock size={11} className="text-amber-400" /> : <Unlock size={11} />}
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <section className="rounded border border-neutral-800 bg-neutral-900/40 p-2">
          <div className="mb-1.5 flex items-center gap-2">
            <input
              value={selected.name}
              disabled={busy || selected.locked}
              onChange={(event) => onEdit([{ op: 'update-mesh', meshId: selected.id, patch: { name: event.target.value.slice(0, 120) || 'Mesh' } }])}
              className="min-w-0 flex-1 rounded bg-neutral-950/60 px-1.5 py-1 text-[11px] text-neutral-100 outline-none focus:ring-1 focus:ring-sky-600 disabled:text-neutral-500"
            />
            <button
              type="button"
              onClick={() => onExportMesh(selected.id)}
              className="shrink-0 rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
              title="Export this geometry"
            >
              <Download size={12} />
            </button>
            <button
              type="button"
              disabled={busy || selected.locked}
              onClick={() => { onEdit([{ op: 'remove-mesh', meshId: selected.id }]); onSelect(null); }}
              className="shrink-0 rounded p-1 text-neutral-500 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-40"
              title="Remove this mesh"
            >
              <Trash2 size={12} />
            </button>
          </div>

          {(['position', 'rotation', 'scale'] as const).map((field) => (
            <div key={field} className="mb-1 flex items-center gap-1.5">
              <span className="w-14 shrink-0 text-[11px] text-neutral-500">
                {field === 'rotation' ? 'rotate°' : field}
              </span>
              {AXES.map((axis) => (
                <input
                  key={axis}
                  type="number"
                  value={selected[field][axis]}
                  step={field === 'rotation' ? 5 : field === 'scale' ? 0.05 : 0.01}
                  disabled={busy || selected.locked}
                  onChange={(event) => transform(field, axis, Number(event.target.value))}
                  className="w-full min-w-0 rounded bg-neutral-950/60 px-1 py-0.5 text-right text-[11px] tabular-nums text-neutral-200 outline-none focus:ring-1 focus:ring-sky-600 disabled:text-neutral-600"
                />
              ))}
            </div>
          ))}
          <div className="mt-1.5 flex items-center gap-2">
            <button
              type="button"
              disabled={busy || selected.locked}
              onClick={() => onEdit([{
                op: 'update-mesh',
                meshId: selected.id,
                patch: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
              }])}
              className="rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
            >
              Reset transform
            </button>
            {textureReady && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onTexture(selected.id)}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-sky-300 hover:bg-sky-950/40 disabled:opacity-40"
                title="Generate PBR maps for this mesh"
              >
                <Sparkles size={11} /> Texture this
              </button>
            )}
          </div>

          <dl className="mt-2 grid grid-cols-2 gap-x-3 border-t border-neutral-800 pt-1.5 text-[10px] text-neutral-500">
            <dt>Triangles</dt><dd className="text-right tabular-nums text-neutral-300">{number(selected.stats.triangles)}</dd>
            <dt>Vertices</dt><dd className="text-right tabular-nums text-neutral-300">{number(selected.stats.vertices)}</dd>
            <dt>Parts</dt><dd className="text-right tabular-nums text-neutral-300">{selected.stats.submeshes}</dd>
            <dt>UV sets</dt><dd className="text-right tabular-nums text-neutral-300">{selected.stats.uvSets}</dd>
            <dt>Normals</dt><dd className="text-right text-neutral-300">{selected.stats.hasNormals ? 'yes' : 'no'}</dd>
            <dt>Tangents</dt><dd className="text-right text-neutral-300">{selected.stats.hasTangents ? 'yes' : 'no'}</dd>
          </dl>
          {selected.source?.prompt && (
            <p className="mt-1.5 border-t border-neutral-800 pt-1.5 text-[10px] leading-snug text-neutral-500">
              Generated from: <span className="text-neutral-400">{selected.source.prompt.slice(0, 240)}</span>
            </p>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- notes

interface NotesProps {
  document: ModelDocument;
  pendingAnchor: { meshId: string | null; point: Vec3 | null } | null;
  onClearAnchor(): void;
  onEdit(edits: ModelEdit[]): void;
  busy: boolean;
}

export function Notes({ document: model, pendingAnchor, onClearAnchor, onEdit, busy }: NotesProps) {
  const [draft, setDraft] = useState('');
  const [showResolved, setShowResolved] = useState(false);

  const add = useCallback(() => {
    const body = draft.trim();
    if (!body) return;
    const note: ModelNote = {
      id: `note-${Date.now().toString(36)}`,
      body: body.slice(0, 4000),
      author: 'person',
      createdAt: new Date().toISOString(),
      anchor: pendingAnchor,
      resolved: false,
    };
    onEdit([{ op: 'add-note', note }]);
    setDraft('');
    onClearAnchor();
  }, [draft, pendingAnchor, onEdit, onClearAnchor]);

  const visible = model.notes.filter((note) => showResolved || !note.resolved);
  const anchorName = pendingAnchor?.meshId
    ? model.meshes.find((mesh) => mesh.id === pendingAnchor.meshId)?.name ?? pendingAnchor.meshId
    : null;

  return (
    <div className="flex flex-col gap-2 p-2 text-xs">
      <header className="flex items-center justify-between">
        <h3 className="font-medium text-neutral-300">Notes</h3>
        <label className="flex items-center gap-1 text-[11px] text-neutral-500">
          <input type="checkbox" checked={showResolved} onChange={(event) => setShowResolved(event.target.checked)} />
          show resolved
        </label>
      </header>

      <div className="rounded border border-neutral-800 bg-neutral-900/40 p-1.5">
        {pendingAnchor && (
          <div className="mb-1 flex items-center gap-1.5 text-[10px] text-sky-300">
            <Crosshair size={10} />
            <span className="min-w-0 truncate">
              Anchored to {anchorName}
              {pendingAnchor.point && ` at ${pendingAnchor.point.x.toFixed(2)}, ${pendingAnchor.point.y.toFixed(2)}, ${pendingAnchor.point.z.toFixed(2)}`}
            </span>
            <button type="button" onClick={onClearAnchor} className="shrink-0 rounded p-0.5 hover:bg-neutral-800" title="Drop the anchor">
              <X size={10} />
            </button>
          </div>
        )}
        <textarea
          value={draft}
          rows={2}
          placeholder="What needs changing? Click the model first to anchor a note to a spot on it."
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); add(); }
          }}
          className="w-full resize-y rounded bg-neutral-950/60 p-1.5 text-[11px] leading-snug text-neutral-100 outline-none focus:ring-1 focus:ring-sky-600"
        />
        <div className="mt-1 flex items-center justify-between">
          <span className="text-[10px] text-neutral-600">⌘/Ctrl + Enter</span>
          <button
            type="button"
            disabled={busy || !draft.trim()}
            onClick={add}
            className="flex items-center gap-1 rounded bg-neutral-800 px-2 py-0.5 text-[11px] text-neutral-200 hover:bg-neutral-700 disabled:opacity-40"
          >
            <MessageSquarePlus size={11} /> Add
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="text-[11px] text-neutral-500">No notes. Atoma’s review marks appear here too.</p>
      ) : (
        <ul className="space-y-1">
          {[...visible].reverse().map((note) => {
            const anchored = note.anchor?.meshId
              ? model.meshes.find((mesh) => mesh.id === note.anchor?.meshId)?.name
              : null;
            return (
              <li key={note.id} className={`rounded border p-1.5 ${note.resolved ? 'border-neutral-800/60 bg-neutral-900/20 opacity-60' : 'border-neutral-800 bg-neutral-900/40'}`}>
                <div className="flex items-start gap-1.5">
                  <span className={`mt-0.5 shrink-0 rounded px-1 text-[9px] uppercase tracking-wide ${
                    note.author === 'atoma' ? 'bg-sky-950 text-sky-300' : 'bg-neutral-800 text-neutral-400'
                  }`}
                  >
                    {note.author}
                  </span>
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[11px] leading-snug text-neutral-200">{note.body}</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEdit([{ op: 'update-note', noteId: note.id, patch: { resolved: !note.resolved } }])}
                    className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-emerald-300 disabled:opacity-40"
                    title={note.resolved ? 'Reopen' : 'Resolve'}
                  >
                    <Check size={11} />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEdit([{ op: 'remove-note', noteId: note.id }])}
                    className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-40"
                    title="Delete"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                {anchored && (
                  <div className="mt-0.5 flex items-center gap-1 text-[10px] text-neutral-500">
                    <Crosshair size={9} /> {anchored}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- generation

interface GenerateProps {
  state: ModelGenerationState | null;
  documentId: string;
  onGenerate(request: Record<string, unknown>): void;
  onCancel(id: string): void;
  onConfigure(profile: unknown): void;
  onOpenSetup(): void;
  busy: boolean;
}

function JobRow({ job, onCancel }: { job: ModelGenerationJob; onCancel(id: string): void }) {
  return (
    <li className="rounded border border-neutral-800 bg-neutral-900/40 p-1.5">
      <div className="flex items-center gap-1.5">
        {job.state === 'running' && <Loader2 size={11} className="shrink-0 animate-spin text-sky-400" />}
        <span className="shrink-0 text-[10px] uppercase tracking-wide text-neutral-500">{job.kind}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-neutral-300" title={job.prompt}>{job.prompt}</span>
        <span className={`shrink-0 text-[10px] ${
          job.state === 'completed' ? 'text-emerald-400'
            : job.state === 'failed' ? 'text-red-400' : 'text-neutral-500'
        }`}
        >
          {job.state === 'running' ? job.phase : job.state}
        </span>
        {job.state === 'running' && (
          <button type="button" onClick={() => onCancel(job.id)} className="shrink-0 rounded p-0.5 text-neutral-500 hover:text-red-300" title="Cancel">
            <X size={11} />
          </button>
        )}
      </div>
      {job.state === 'running' && (
        <div className="mt-1 h-0.5 overflow-hidden rounded bg-neutral-800">
          <div className="h-full bg-sky-500 transition-all" style={{ width: `${Math.round(job.progress * 100)}%` }} />
        </div>
      )}
      {job.error && <p className="mt-1 text-[10px] leading-snug text-red-300">{job.error}</p>}
    </li>
  );
}

export function Generate({ state, documentId, onGenerate, onCancel, onConfigure, onOpenSetup, busy }: GenerateProps) {
  const [prompt, setPrompt] = useState('');
  const [concept, setConcept] = useState<{ name: string; dataUrl: string } | null>(null);
  const jobs = (state?.jobs ?? []).filter((job) => job.documentId === documentId);
  const running = jobs.some((job) => job.state === 'running');

  const attach = useCallback((file: File | null) => {
    if (!file) { setConcept(null); return; }
    if (!/^image\/(png|jpeg)$/.test(file.type)) return;
    const reader = new FileReader();
    reader.onload = () => setConcept({ name: file.name, dataUrl: String(reader.result) });
    reader.readAsDataURL(file);
  }, []);

  return (
    <div className="flex flex-col gap-2 p-2 text-xs">
      {state?.blocked && (
        <div className="rounded border border-amber-900/60 bg-amber-950/25 p-2">
          <p className="text-[11px] leading-relaxed text-amber-200">{state.blocked}</p>
          <button type="button" onClick={onOpenSetup} className="mt-1 text-[11px] text-sky-300 underline">
            Open the stack setup
          </button>
        </div>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-[11px] text-neutral-400">What to make</span>
        <textarea
          value={prompt}
          rows={3}
          placeholder="A weathered iron lantern, hinged door, rust at the seams — game prop, single object, neutral pose."
          disabled={busy}
          onChange={(event) => setPrompt(event.target.value)}
          className="w-full resize-y rounded bg-neutral-950/60 p-1.5 text-[11px] leading-snug text-neutral-100 outline-none focus:ring-1 focus:ring-sky-600"
        />
      </label>

      <div className="flex items-center gap-2">
        <label className="flex cursor-pointer items-center gap-1 rounded bg-neutral-800 px-2 py-1 text-[11px] text-neutral-200 hover:bg-neutral-700">
          <Upload size={11} />
          {concept ? 'Replace concept art' : 'Concept art'}
          <input
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            onChange={(event) => attach(event.target.files?.[0] ?? null)}
          />
        </label>
        {concept && (
          <>
            <img src={concept.dataUrl} alt={concept.name} className="h-8 w-8 rounded border border-neutral-700 object-cover" />
            <span className="min-w-0 flex-1 truncate text-[10px] text-neutral-500">{concept.name}</span>
            <button type="button" onClick={() => setConcept(null)} className="rounded p-0.5 text-neutral-500 hover:text-red-300">
              <X size={11} />
            </button>
          </>
        )}
      </div>

      {state && (
        <div className="grid grid-cols-2 gap-2 rounded border border-neutral-800 bg-neutral-900/40 p-1.5">
          <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
            Bake resolution
            <select
              value={state.profile.resolution}
              disabled={busy || running}
              onChange={(event) => onConfigure({ ...state.profile, resolution: Number(event.target.value) })}
              className="rounded bg-neutral-950/60 px-1 py-0.5 text-[11px] text-neutral-200 outline-none"
            >
              {[512, 1024, 1536].map((value) => <option key={value} value={value}>{value}³</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
            Triangle budget
            <input
              type="number"
              min={0}
              max={2000000}
              step={1000}
              value={state.profile.triangleBudget}
              disabled={busy || running}
              onChange={(event) => onConfigure({ ...state.profile, triangleBudget: Number(event.target.value) })}
              className="rounded bg-neutral-950/60 px-1 py-0.5 text-right text-[11px] tabular-nums text-neutral-200 outline-none"
            />
          </label>
        </div>
      )}

      <button
        type="button"
        disabled={busy || running || !prompt.trim() || Boolean(state?.blocked)}
        onClick={() => {
          onGenerate({ kind: 'geometry', prompt: prompt.trim(), conceptDataUrl: concept?.dataUrl });
        }}
        className="flex items-center justify-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500"
      >
        <Sparkles size={13} /> {running ? 'A job is running' : 'Generate geometry'}
      </button>

      {jobs.length > 0 && (
        <ul className="space-y-1">
          {[...jobs].reverse().slice(0, 8).map((job) => <JobRow key={job.id} job={job} onCancel={onCancel} />)}
        </ul>
      )}
    </div>
  );
}

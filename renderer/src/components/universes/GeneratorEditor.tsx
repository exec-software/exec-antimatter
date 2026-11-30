import { useEffect, useRef, useState } from 'react';
import type { GeneratorBinding } from '../../../../src/api/generators';
import type { UniverseGeneratorView } from '../../../../src/api/universes';
import type { ProviderConfig } from '../../types';
import { readFormDraft, writeFormDraft, clearFormDraft, formDraftStatus } from '../../lib/formDrafts';

/** Each binding is saved as one edit, so typing never races IPC responses. */
export function GeneratorEditor({ entry, save, providers, onManageConnections, presentation = 'panel' }: {
  entry: UniverseGeneratorView;
  save(id: string, binding: GeneratorBinding): Promise<void>;
  providers: ProviderConfig[];
  onManageConnections(): void;
  presentation?: 'panel' | 'profile';
}) {
  const { spec, binding, problem } = entry;
  const localWan = spec.adapter === 'beholdd-video';
  const key = `movie-generator:${spec.id}`;
  const [draft, setDraft] = useState<GeneratorBinding>(() => readFormDraft(key, (value): value is GeneratorBinding => {
    const candidate = value as Partial<GeneratorBinding> | null;
    return !!candidate && candidate.generatorId === spec.id && typeof candidate.enabled === 'boolean'
      && ['endpoint', 'unit', 'workflow', 'model', 'credentialRef'].every((field) => typeof candidate[field as keyof GeneratorBinding] === 'string')
      && (candidate.sourceId === undefined || typeof candidate.sourceId === 'string')
      && ['steps', 'guidance'].every((field) => candidate[field as keyof GeneratorBinding] === undefined || typeof candidate[field as keyof GeneratorBinding] === 'number' && Number.isFinite(candidate[field as keyof GeneratorBinding]));
  }) ?? { ...binding });
  const dirty = useRef(JSON.stringify(draft) !== JSON.stringify(binding));
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectedSource = providers.find((source) => source.id === draft.sourceId && (!localWan || source.kind === 'beholdd'));
  const connectionAddress = (() => {
    if (!selectedSource) return '';
    try {
      const url = new URL(selectedSource.baseUrl);
      url.username = ''; url.password = ''; url.search = ''; url.hash = '';
      return url.toString();
    } catch { return 'Invalid connection address'; }
  })();
  useEffect(() => { if (!dirty.current) setDraft({ ...binding }); }, [binding]);
  const change = (patch: Partial<GeneratorBinding>) => {
    const next = { ...draft, ...patch };
    dirty.current = true;
    setDraft(next);
    writeFormDraft(key, next);
  };
  const field = 'w-full rounded border border-line bg-surface-3 px-2 py-1 text-[11px] text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none';
  const input = (property: 'endpoint' | 'unit' | 'workflow' | 'model' | 'credentialRef', label: string, placeholder: string) =>
    <label className="block space-y-1 text-[10px] text-ink-3">
      <span>{label}</span>
      <input aria-label={`${spec.name} ${label.toLowerCase()}`} className={field} value={draft[property] ?? ''}
        placeholder={placeholder} disabled={saving} onChange={(event) => change({ [property]: event.target.value })} />
    </label>;
  return <form className={presentation === 'profile' ? 'space-y-3' : 'rounded border border-line p-2'} aria-label={`${spec.name} configuration`} onSubmit={async (event) => {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true); setError('');
    try {
      await save(spec.id, draft);
      dirty.current = false;
      clearFormDraft(key, draft);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That generator could not be saved.');
    } finally { savingRef.current = false; setSaving(false); }
  }}>
    <label className="flex items-center gap-2">
      <input type="checkbox" aria-label={`Enable ${spec.name}`} checked={draft.enabled} disabled={saving}
        onChange={(event) => change({ enabled: event.target.checked })} />
      <span className="text-xs text-ink">{spec.name}</span>
      {!dirty.current && !problem && (!localWan || selectedSource) && <span className="ml-auto text-[10px] text-primary">configured</span>}
    </label>
    <p className="mt-1 text-[10px] leading-relaxed text-ink-3">{spec.note}</p>
    {draft.enabled && <div className="mt-2 space-y-2">
      {localWan ? <>
        <label className="block space-y-1 text-[10px] text-ink-3">
          <span>Beholdd connection</span>
          <select aria-label={`${spec.name} connection`} className={field} value={draft.sourceId ?? ''} disabled={saving}
            onChange={(event) => change({ sourceId: event.target.value })}>
            <option value="">Choose a Beholdd connection</option>
            {draft.sourceId && !selectedSource && <option value={draft.sourceId} disabled>Selected connection unavailable</option>}
            {providers.filter((source) => source.kind === 'beholdd').map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
        </label>
        {selectedSource && <p className="break-all text-[10px] text-ink-3" aria-label={`${spec.name} connection address`}>{connectionAddress}</p>}
        {draft.sourceId && !selectedSource && <p className="text-[10px] text-warning">This connection is unavailable. Choose a saved Beholdd connection to render.</p>}
        {!providers.some((source) => source.kind === 'beholdd') && <p className="text-[10px] text-ink-3">Add a Beholdd connection in Settings to use Wan.</p>}
        <button type="button" onClick={onManageConnections} className="rounded border border-line px-2 py-1 text-[11px] text-ink-2 hover:text-ink">Manage connections</button>
        <p className="text-[10px] leading-relaxed text-ink-3">Wan 2.2 runs in Beholdd. Movie checks video support before rendering; the server loads the model on first use and keeps it available for later renders.</p>
        <details className="rounded border border-line p-2">
          <summary className="cursor-pointer text-[11px] text-ink-2" aria-label={`${spec.name} advanced settings`}>Advanced</summary>
          <div className="mt-2 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-[10px] text-ink-3"><span>Steps</span>
                <input aria-label={`${spec.name} steps`} type="number" min={1} max={50} step={1} className={field}
                  value={draft.steps ?? spec.defaults?.steps ?? 20} disabled={saving} onChange={(event) => change({ steps: Number(event.target.value) })} />
              </label>
              <label className="block space-y-1 text-[10px] text-ink-3"><span>Guidance</span>
                <input aria-label={`${spec.name} guidance`} type="number" min={0} max={10} step={0.1} className={field}
                  value={draft.guidance ?? spec.defaults?.guidance ?? 1} disabled={saving} onChange={(event) => change({ guidance: Number(event.target.value) })} />
              </label>
            </div>
            <p className="text-[10px] text-ink-3">More steps take longer. Guidance above 1 increases memory use.</p>
          </div>
        </details>
      </> : <>
        {input('endpoint', 'Endpoint', spec.adapter === 'comfy' ? 'http://127.0.0.1:8188' : 'https://…/v1')}
        {spec.adapter === 'unit' && input('unit', 'Service', 'wan-video.service (systemd --user)')}
        {spec.adapter === 'comfy' && input('workflow', 'Workflow', '/path/to/workflow-api.json')}
        {spec.adapter === 'comfy' && <p className="text-[10px] text-ink-3">Export a working workflow from ComfyUI in API format. A node input must contain %prompt%; a fixed exported prompt is rejected. Use %width%, %height% and %frames% for shot dimensions. A seed is recorded only when %seed% is wired into a node input.</p>}
        {input('model', 'Model', "Blank uses the endpoint’s default")}
        {spec.adapter !== 'comfy' && input('credentialRef', 'Credential name', 'Environment variable name; leave blank for local services')}
      </>}
    </div>}
    {spec.weights && <p className="mt-2 text-[10px] leading-relaxed text-ink-3">{spec.weights.repoId} · {spec.weights.licence}</p>}
    <div className="mt-2 flex items-center gap-2">
      <button type="submit" aria-label={`Save ${spec.name}`} disabled={saving}
        className="rounded bg-primary px-2 py-1 text-[11px] text-on-primary disabled:opacity-40">{saving ? 'Saving…' : presentation === 'profile' ? 'Save profile' : 'Save generator'}</button>
      {dirty.current && <span className="text-[10px] text-ink-3">Unsaved changes</span>}
    </div>
    {!dirty.current && problem && <p className="mt-2 text-[10px] text-warning">{problem}</p>}
    {(error || formDraftStatus(key).error) && <p role="alert" className="mt-2 text-[10px] text-danger">{error || formDraftStatus(key).error}</p>}
  </form>;
}


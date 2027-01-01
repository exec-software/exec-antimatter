import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Play, RefreshCw, Save, Star, Trash2 } from 'lucide-react';
import { assertWorkloadDescription, assertWorkloadName, assertWorkloadSettings, type ModelWorkloadsView, type WorkloadSettings } from '../../../../src/api/modelWorkloads';
import type { ModelRuntimeProfile, ModelRuntimeProfileState } from '../../../../src/api/modelRuntimeProfiles';
import type { ModelProfile } from '../../types';
import { ThinkingLevelField } from '../settings/ThinkingLevelField';
import { ConfirmDialog } from '../ConfirmDialog';
import { ModelMetadataEditor } from './ModelMetadataEditor';
import { ModelProfileNodes } from './ModelProfileNodes';
import { clearFormDraft, readFormDraft, writeFormDraft } from '../../lib/formDrafts';
import { catalogProfileDeployment, deploymentLabel, profileTitle, modelTitle, profileVariant, type CatalogProfile, type CatalogSnapshot } from './modelCatalog';

const field = 'mt-1 block w-full rounded-md border border-line bg-surface-2 px-2.5 py-2 text-xs text-ink focus:border-primary/60 focus:outline-none disabled:opacity-60';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-[11px] text-ink-2 transition hover:border-primary/60 disabled:opacity-40';
const reason = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
interface Draft {
  name: string; description: string; instructions: string; context: string; output: string; calls: string;
  thinking: WorkloadSettings['thinkingLevel']; compaction: 'summarize' | 'drop'; nodes: string;
  runtimeEnabled: boolean; runtimeContext: string; parallel: string; modelPath: string;
}
const initialDraft = (profile: CatalogProfile, state: ModelRuntimeProfileState | null): Draft => {
  const runtime = profile.runtime ?? state?.profiles.find((entry) => entry.id === state.activeProfileId) ?? state?.actual;
  return { name: profile.name, description: profile.description, instructions: profile.settings.instructions ?? '',
    context: profile.settings.contextTokens === undefined ? '' : String(profile.settings.contextTokens),
    output: profile.settings.maxOutputTokens === undefined ? '' : String(profile.settings.maxOutputTokens),
    calls: profile.settings.maxToolCallsPerMessage === undefined ? '' : String(profile.settings.maxToolCallsPerMessage),
    thinking: profile.settings.thinkingLevel ?? 'default', compaction: profile.settings.compaction ?? 'summarize',
    nodes: profile.settings.nodes?.join('\n') ?? '', runtimeEnabled: !!profile.runtimeId,
    runtimeContext: String(runtime?.contextTokens ?? 32768), parallel: String(runtime?.parallel ?? 1), modelPath: runtime?.modelPath ?? '' };
};
const settingsFrom = (draft: Draft, previous: WorkloadSettings): WorkloadSettings => {
  const result = { ...previous, instructions: draft.instructions, thinkingLevel: draft.thinking ?? 'default', compaction: draft.compaction };
  for (const [key, raw] of [['contextTokens', draft.context], ['maxOutputTokens', draft.output], ['maxToolCallsPerMessage', draft.calls]] as const) {
    if (!raw.trim()) delete result[key]; else { const value = Number(raw); if (!Number.isSafeInteger(value) || value < 1) throw new Error('Context, reply and tool limits must be positive whole numbers, or blank.'); result[key] = value; }
  }
  const nodes = draft.nodes.split(/\s+/).filter(Boolean);
  if (nodes.length) result.nodes = nodes; else delete result.nodes;
  if (!draft.runtimeEnabled) delete result.runtimeProfileId;
  return result;
};

/** A single selected profile owns its prompt, runtime and connection. No nested profile lists. */
export function ModelProfileEditor({ profile, snapshot, active, onRefresh, onSelected, onUse, onError, onManageConnections, actionLabel, selectedLabel, assignmentOnly }: {
  profile: CatalogProfile; snapshot: CatalogSnapshot; active: boolean;
  onRefresh(): Promise<void>;
  onSelected(profileId: string): void;
  onUse(workloadId?: string): void;
  onError(message: string): void;
  onManageConnections(): void;
  actionLabel: string; selectedLabel: string; assignmentOnly: boolean;
}) {
  const { source, model } = profile.entry;
  const api = window.electronAPI?.modelWorkloads;
  const runtimeApi = window.electronAPI?.modelRuntimeProfiles;
  const state = snapshot.runtime;
  const key = `model-profile:${source.id}:${model.id}:${profile.id}`;
  const base = initialDraft(profile, state);
  const [draft, setDraft] = useState<Draft>(() => readFormDraft(key, (value): value is Draft => {
    const entry = value as Partial<Draft> | null;
    return !!entry && typeof entry.name === 'string' && typeof entry.runtimeEnabled === 'boolean'
      && ['description','instructions','context','output','calls','nodes','runtimeContext','parallel','modelPath'].every((name) => typeof entry[name as keyof Draft] === 'string');
  }) ?? base);
  const [pending, setPending] = useState('');
  const busy = useRef(false);
  const mounted = useRef(true);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [resolved, setResolved] = useState<ModelProfile | null>(null);
  const [showNodes, setShowNodes] = useState(false);
  const comparable = (value: Draft) => value.runtimeEnabled ? value : { ...value, runtimeContext: '', parallel: '', modelPath: '' };
  const dirty = JSON.stringify(comparable(draft)) !== JSON.stringify(comparable(base));
  const previousBase = useRef(base);
  const baseKey = JSON.stringify(base);
  useEffect(() => {
    const previous = previousBase.current;
    previousBase.current = base;
    setDraft((current) => JSON.stringify(comparable(current)) === JSON.stringify(comparable(previous)) ? base : current);
  }, [baseKey]);
  const runtimeLocked = !!profile.runtime && (profile.runtime.baseline || profile.runtime.id === state?.activeProfileId);
  const verifiedRuntime = !!state && !!profile.runtime && profile.runtimeId === state.activeProfileId
    && !state.recoveryOnly && !state.applying && !!state.actual
    && state.actual.contextTokens === profile.runtime.contextTokens && state.actual.parallel === profile.runtime.parallel
    && (state.actual.modelPath ?? null) === (profile.runtime.modelPath ?? null);
  const fullyActive = active && (assignmentOnly || !profile.runtimeId || verifiedRuntime);
  const needsRuntimeApply = !!profile.runtimeId && !verifiedRuntime;
  const runtimeUnavailable = !!profile.runtimeId && !profile.runtime;
  const restricted = !!state?.recoveryOnly || !!state && !state.supported;
  useEffect(() => {
    mounted.current = true;
    void api?.resolve(source.id, model.id).then((value) => { if (mounted.current) setResolved(value); }).catch(() => {});
    return () => { mounted.current = false; };
  }, [api, source.id, model.id]);
  const change = (patch: Partial<Draft>) => { const next = { ...draft, ...patch }; setDraft(next); writeFormDraft(key, next); };
  const run = async (label: string, operation: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true; setPending(label); setError(''); onError('');
    try { await operation(); }
    catch (cause) { const message = reason(cause); if (mounted.current) setError(message); onError(message); }
    finally { busy.current = false; if (mounted.current) setPending(''); }
  };
  const settings = () => assertWorkloadSettings(settingsFrom(draft, profile.settings));
  const chosenWorkload = (view: ModelWorkloadsView, previous: Set<string>) => view.workloads.find((entry) => !previous.has(entry.id));
  const create = async (name: string, config: WorkloadSettings, description = draft.description) => {
    const before = new Set(snapshot.workloads.workloads.map((entry) => entry.id));
    const next = await api.create(source.id, model.id, { name: name.slice(0, 60), description, settings: config });
    const created = chosenWorkload(next, before);
    if (!created) throw new Error('The new profile was not returned. Refresh the model before continuing.');
    return created;
  };
  const save = () => run('Saving', async () => {
    const name = assertWorkloadName(draft.name);
    const description = assertWorkloadDescription(draft.description);
    const config = settings();
    let createdRuntime: ModelRuntimeProfile | undefined;
    let settledRuntime = profile.runtime;
    let replacedRuntimeId: string | undefined;
    let linked = false;
    try {
      if (draft.runtimeEnabled) {
        if (!runtimeApi) throw new Error('Restart Antimatter to configure the runtime.');
        if (restricted) throw new Error(state?.reason || 'Restore or verify this engine before changing its runtime configuration.');
        const contextTokens = Number(draft.runtimeContext), parallel = Number(draft.parallel);
        if (!Number.isSafeInteger(contextTokens) || !Number.isSafeInteger(parallel)) throw new Error('Runtime context and parallel slots must be whole numbers.');
        let runtime = profile.runtime;
        let current = state;
        if (profile.runtimeId && !runtime) throw new Error('The linked engine configuration is missing. Disable custom runtime or restore that configuration.');
        if (!runtime) {
          if (!current?.captured) current = await runtimeApi.capture(source.id, model.id);
          const activeId = current.activeProfileId;
          const original = current.profiles.find((entry) => entry.id === activeId) ?? current.profiles.find((entry) => entry.baseline);
          if (!original) throw new Error('No engine configuration is available to copy.');
          const before = new Set(current.profiles.map((entry) => entry.id));
          current = await runtimeApi.copy(source.id, model.id, original.id);
          runtime = createdRuntime = current.profiles.find((entry) => !before.has(entry.id));
          if (!runtime) throw new Error('The engine configuration could not be copied.');
        }
        const changed = contextTokens !== runtime.contextTokens || parallel !== runtime.parallel || draft.modelPath !== (runtime.modelPath ?? '');
        if (changed) {
          if (runtimeLocked) throw new Error('Make a copy of this profile before changing an active or original runtime.');
          // Stage runtime edits in a copy. If saving the prompt profile fails, its old engine
          // allocation is still intact and the unlinked staged copy can be removed safely.
          if (!createdRuntime) {
            const previousId = runtime.id;
            const next = await runtimeApi.copy(source.id, model.id, previousId);
            const known = new Set(state?.profiles.map((entry) => entry.id));
            runtime = createdRuntime = next.profiles.find((entry) => !known.has(entry.id));
            if (!runtime) throw new Error('The engine configuration could not be copied.');
            const shared = snapshot.workloads.workloads.some((entry) => entry.settings.runtimeProfileId === previousId && entry.id !== profile.workload?.id);
            if (!shared) replacedRuntimeId = previousId;
          }
          const updated = await runtimeApi.update(source.id, model.id, runtime.id, { name, contextTokens, parallel,
            ...(state?.quantizations.length ? { modelPath: draft.modelPath || null } : {}) });
          runtime = updated.profiles.find((entry) => entry.id === runtime!.id) ?? runtime;
        }
        config.runtimeProfileId = runtime.id;
        settledRuntime = runtime;
      }
      const saved = profile.workload
        ? (await api.update(source.id, model.id, profile.workload.id, { name, description, settings: config })).workloads.find((entry) => entry.id === profile.workload!.id)!
        : await create(name, config, description);
      linked = true;
      if (replacedRuntimeId) {
        await runtimeApi?.remove(source.id, model.id, replacedRuntimeId).catch((cause) => {
          onError(`Profile saved. Its previous engine configuration was kept: ${reason(cause)}`);
        });
      }
      clearFormDraft(key, draft);
      if (mounted.current) setDraft(initialDraft({ ...profile, name: saved.name, description: saved.description, settings: saved.settings, workload: saved, runtimeId: saved.settings.runtimeProfileId, runtime: draft.runtimeEnabled ? settledRuntime : undefined }, state));
      await onRefresh(); onSelected(`workload:${saved.id}`);
    } catch (cause) {
      if (createdRuntime && !linked) await runtimeApi?.remove(source.id, model.id, createdRuntime.id).catch(() => {});
      throw cause;
    }
  });
  const copy = () => run('Copying', async () => {
    const config = { ...profile.settings };
    let copiedRuntime: string | undefined;
    let linked = false;
    try {
      if (profile.runtimeId) {
        if (!runtimeApi || !profile.runtime) throw new Error('The linked runtime is unavailable. Restore it before copying this profile.');
        const before = new Set(state?.profiles.map((entry) => entry.id));
        const next = await runtimeApi.copy(source.id, model.id, profile.runtimeId);
        copiedRuntime = next.profiles.find((entry) => !before.has(entry.id))?.id;
        if (!copiedRuntime) throw new Error('The engine configuration could not be copied.');
        config.runtimeProfileId = copiedRuntime;
      }
      const saved = await create(`${profile.name.slice(0, 55)} copy`, config, profile.description);
      linked = true; await onRefresh(); onSelected(`workload:${saved.id}`);
    } catch (cause) { if (copiedRuntime && !linked) await runtimeApi?.remove(source.id, model.id, copiedRuntime).catch(() => {}); throw cause; }
  });
  const use = () => run('Applying', async () => {
    if (assignmentOnly) { onUse(); return; }
    if (!api?.activate) throw new Error('Restart Antimatter to activate model profiles.');
    let id = profile.workload?.id;
    if (profile.legacyRuntime) {
      const saved = await create(profile.name, profile.settings, profile.description); id = saved.id;
      await onRefresh(); onSelected(`workload:${id}`);
    }
    const selected = await api.activate(source.id, model.id, id);
    onUse(selected.workloadId);
    await onRefresh();
  });
  const remove = () => run('Removing', async () => {
    setConfirmRemove(false);
    let removedWorkload = false;
    try {
      if (profile.workload) { await api.remove(source.id, model.id, profile.workload.id); removedWorkload = true; }
      const shared = snapshot.workloads.workloads.some((entry) => entry.id !== profile.workload?.id && entry.settings.runtimeProfileId === profile.runtimeId);
      if (profile.runtime && !shared) await runtimeApi?.remove(source.id, model.id, profile.runtime.id);
      clearFormDraft(key, draft); await onRefresh(); onSelected('');
    } catch (cause) {
      await onRefresh();
      if (removedWorkload) {
        clearFormDraft(key, draft); onSelected('');
        throw new Error(`The prompt profile was removed, but its engine configuration was kept: ${reason(cause)}`);
      }
      throw cause;
    }
  });

  return <section aria-label={`Profile ${profile.name}`} data-model-profile={profile.id} className="min-w-0">
    <div className="flex flex-wrap items-start gap-3 border-b border-line pb-4">
      <div className="min-w-0 flex-1"><p className="text-[10px] uppercase tracking-wide text-ink-3">Model profile</p><h3 className="mt-1 truncate text-base font-medium text-ink">{profileTitle(profile)}</h3>
        <p className="mt-1 truncate text-xs text-ink-3">{[modelTitle(profile.entry), profileVariant(profile.entry), profile.name !== 'Default' && source.name].filter(Boolean).join(' · ')}</p></div>
      <span className="rounded-full bg-accent/10 px-2 py-1 text-[10px] text-accent">{deploymentLabel(catalogProfileDeployment(profile))}</span>
    </div>
    <div className="my-4 flex flex-wrap gap-2">
      <button type="button" aria-label={assignmentOnly ? 'Assign model default profile' : 'Use profile'} className={`${button} border-primary/40 text-primary`} disabled={!!pending || dirty || !assignmentOnly && (runtimeUnavailable || needsRuntimeApply && !!state?.busy) || fullyActive} onClick={() => void use()}><Play size={12} />{pending === 'Applying' ? 'Applying…' : fullyActive ? selectedLabel : assignmentOnly ? 'Assign model default' : actionLabel}</button>
      <button type="button" className={button} disabled={!!pending || dirty || runtimeUnavailable} onClick={() => void copy()}><Copy size={12} />Copy profile</button>
      <button type="button" aria-label="Refresh profile state" className={button} disabled={!!pending} onClick={() => void run('Refreshing', onRefresh)}><RefreshCw size={12} />{pending === 'Refreshing' ? 'Refreshing…' : 'Refresh'}</button>
      {profile.workload && !profile.isDefault && <button type="button" className={button} disabled={!!pending || dirty} onClick={() => void run('Updating', async () => { await api.setDefault(source.id, model.id, profile.workload!.id); await onRefresh(); })}><Star size={12} />Make default</button>}
      {profile.isDefault && <span className="inline-flex items-center gap-1 px-2 text-[10px] text-ink-3"><Star size={10} />Default</span>}
    </div>
    {assignmentOnly && <p className="mb-3 text-[11px] text-ink-3">This assignment uses the model’s default profile. It does not change the chat model or apply an engine configuration.</p>}
    {error && <p role="alert" className="mb-3 text-xs text-danger">{error}</p>}
    {runtimeUnavailable && <p role="alert" className="mb-3 text-xs text-danger">This profile references an engine configuration that is unavailable. It will not silently use another runtime.</p>}
    <fieldset disabled={!!pending} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-[11px] text-ink-2">Profile name<input aria-label="Profile name" className={field} value={draft.name} maxLength={60} onChange={(event) => change({ name: event.target.value })} /></label>
        <label className="text-[11px] text-ink-2">Description<input aria-label="Profile description" className={field} value={draft.description} maxLength={500} onChange={(event) => change({ description: event.target.value })} /></label></div>
      <details open className="border-t border-line pt-3"><summary className="cursor-pointer text-xs font-medium text-ink">Prompt and limits</summary>
        <label className="mt-3 block text-[11px] text-ink-2">Instructions<textarea aria-label="Profile instructions" rows={4} className={`${field} resize-y`} value={draft.instructions} onChange={(event) => change({ instructions: event.target.value })} placeholder="Instructions for this way of using the model." /></label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">{([['context','Context window',resolved?.contextTokens],['output','Max reply',resolved?.maxOutputTokens],['calls','Tool calls',resolved?.maxToolCallsPerMessage]] as const).map(([name,label,value]) => <label key={name} className="text-[11px] text-ink-2">{label}<input aria-label={`Profile ${label.toLowerCase()}`} type="number" min={1} className={field} value={draft[name]} onChange={(event) => change({ [name]: event.target.value })} placeholder={profile.isDefault && value ? `Default: ${value.toLocaleString()}` : 'Model default'} /></label>)}</div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2"><ThinkingLevelField source={source} modelId={model.id} value={draft.thinking ?? 'default'} onChange={(thinking) => change({ thinking })} />
          <label className="text-[11px] text-ink-2">On context overflow<select aria-label="Profile compaction" className={field} value={draft.compaction} onChange={(event) => change({ compaction: event.target.value as Draft['compaction'] })}><option value="summarize">Summarize</option><option value="drop">Drop oldest</option></select></label></div>
      </details>
      <details className="border-t border-line pt-3"><summary className="cursor-pointer text-xs font-medium text-ink">Runtime</summary>
        {snapshot.runtimeError && <p className="mt-2 text-xs text-danger">{snapshot.runtimeError}</p>}
        {state?.supported || state?.captured ? <>
          <label className="mt-3 flex items-center gap-2 text-xs text-ink-2"><input type="checkbox" aria-label="Custom runtime" checked={draft.runtimeEnabled} disabled={runtimeLocked || restricted} onChange={(event) => change({ runtimeEnabled: event.target.checked })} />Keep an engine configuration with this profile</label>
          {draft.runtimeEnabled && <>
            {runtimeLocked && <p className="mt-2 text-[11px] text-ink-3">This is the original or active engine configuration. Copy the profile to change its runtime.</p>}
            {restricted && <p className="mt-2 text-[11px] text-danger">{state.reason || 'Verify the engine before editing its configuration.'}</p>}
            <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-[11px] text-ink-2">Context per slot<input aria-label="Runtime context per slot" type="number" min={512} className={field} value={draft.runtimeContext} disabled={runtimeLocked || restricted} onChange={(event) => change({ runtimeContext: event.target.value })} /></label>
              <label className="text-[11px] text-ink-2">Parallel slots<input aria-label="Runtime parallel slots" type="number" min={1} max={16} className={field} value={draft.parallel} disabled={runtimeLocked || restricted} onChange={(event) => change({ parallel: event.target.value })} /></label></div>
            {!!state.quantizations.length && <label className="mt-3 block text-[11px] text-ink-2">Quantization<select aria-label="Runtime quantization" className={field} value={draft.modelPath} disabled={runtimeLocked || restricted} onChange={(event) => change({ modelPath: event.target.value })}><option value="">Service default</option>{state.quantizations.map((variant) => <option key={variant.path} value={variant.path}>{variant.quant} · {(variant.bytes/1e9).toFixed(1)} GB</option>)}{draft.modelPath && !state.quantizations.some((entry) => entry.path === draft.modelPath) && <option value={draft.modelPath}>Missing weights file</option>}</select></label>}
            <p className="mt-2 text-[10px] text-ink-3">Saving does not restart the engine. Use profile applies its runtime when the engine is idle, then selects it for chat.</p>
          </>}
          {!draft.runtimeEnabled && <p className="mt-2 text-[11px] text-ink-3">Uses the connection’s current engine configuration.</p>}
        </> : <p className="mt-2 text-[11px] text-ink-3">{state?.reason || 'This connection manages its own runtime. Prompt and request limits remain configurable above.'}</p>}
        {state?.busy && <p role="status" className="mt-2 text-xs text-warning">The engine is busy. Wait for its current work before applying a runtime.</p>}
      </details>
      <details className="border-t border-line pt-3" onToggle={(event) => setShowNodes(event.currentTarget.open)}><summary className="cursor-pointer text-xs font-medium text-ink">Connection and distribution</summary>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[11px]"><dt className="text-ink-3">Connection</dt><dd className="min-w-0 break-all text-ink-2">{source.name}</dd><dt className="text-ink-3">Endpoint</dt><dd className="min-w-0 break-all text-ink-2">{source.baseUrl}</dd><dt className="text-ink-3">Model ID</dt><dd className="min-w-0 break-all font-mono text-ink-2">{model.id}</dd></dl>
        <button type="button" className={`${button} mt-3`} onClick={onManageConnections}>Manage connection</button>
        {showNodes && <ModelProfileNodes value={draft.nodes} onChange={(nodes) => change({ nodes })} />}
        <label className="mt-3 block text-[11px] text-ink-2">Expected inference nodes<textarea aria-label="Profile inference nodes" className={`${field} resize-y font-mono`} rows={2} value={draft.nodes} onChange={(event) => change({ nodes: event.target.value })} placeholder="host:port, one per line" /></label>
        <p className="mt-1 text-[10px] text-ink-3">Records the nodes this profile expects. Configure matching RPC peers on the engine separately.</p>
        <ModelMetadataEditor key={`${source.id}:${model.id}`} source={source} model={model} />
      </details>
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <button type="button" className={`${button} border-primary/40 text-primary`} disabled={!dirty && !!profile.workload || !draft.name.trim()} onClick={() => void save()}><Save size={12} />{pending === 'Saving' ? 'Saving…' : 'Save profile'}</button>
        {dirty && <><button type="button" className={button} onClick={() => { setDraft(base); clearFormDraft(key, draft); }}>Discard edits</button><span className="text-[10px] text-ink-3">Unsaved changes</span></>}
        {(profile.workload || profile.legacyRuntime) && <button type="button" className={`${button} ml-auto hover:text-danger`} disabled={active || runtimeLocked} onClick={() => setConfirmRemove(true)}><Trash2 size={12} />Delete profile</button>}
        {!dirty && profile.workload && <span className="text-[10px] text-ink-3"><Check size={10} className="inline" /> Saved</span>}
      </div>
    </fieldset>
    {confirmRemove && <ConfirmDialog title="Delete this profile?" message={`Delete “${profile.name}” and its unused saved engine configuration? Model weights and connection credentials are kept.`} confirmLabel="Delete profile" tone="danger" onCancel={() => setConfirmRemove(false)} onConfirm={() => void remove()} />}
  </section>;
}

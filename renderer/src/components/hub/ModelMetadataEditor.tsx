import { useState } from 'react';
import { Eye, EyeOff, Save, Trash2 } from 'lucide-react';
import type { Model, ProviderConfig, ModelMetadataPatch } from '../../types';
import { MODEL_DEPLOYMENTS, modelDeployment, type ModelDeployment } from '../../../../src/api/modelDeployment';
import { deploymentLabel } from './modelCatalog';
import { ConfirmDialog } from '../ConfirmDialog';

const field = 'mt-1 block w-full rounded border border-line bg-surface-2 px-2 py-1.5 text-xs text-ink focus:outline-none focus:border-primary/60';
const button = 'inline-flex items-center gap-1.5 rounded border border-line px-2 py-1.5 text-[11px] text-ink-2 hover:border-primary/60 disabled:opacity-40';
interface MetadataDraft {
  name: string; architecture: string; quantization: string; context: string;
  vision: 'yes' | 'no' | 'unknown'; deployment: ModelDeployment;
}
/** Catalog facts stay source-scoped; profile request limits are edited separately above. */
export function ModelMetadataEditor({ source, model }: { source: ProviderConfig; model: Model }) {
  const current: MetadataDraft = { name: model.name, architecture: model.architecture ?? '', quantization: model.quantization ?? '',
    context: model.contextWindow ? String(model.contextWindow) : '', vision: model.vision === true ? 'yes' : model.vision === false ? 'no' : 'unknown', deployment: modelDeployment(source, model) };
  // A source probe or tree rename can arrive while this editor stays mounted. Retain only
  // intentional edits; untouched fields always use the newest catalog facts.
  const [edits, setEdits] = useState<Partial<MetadataDraft>>({});
  const draft: MetadataDraft = { ...current, ...edits };
  const changed = (Object.keys(edits) as Array<keyof MetadataDraft>).filter((key) => edits[key] !== current[key]);
  const change = <K extends keyof MetadataDraft>(key: K, value: MetadataDraft[K]) => setEdits((previous) => {
    const next = { ...previous };
    if (value === current[key]) delete next[key]; else next[key] = value;
    return next;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [remove, setRemove] = useState(false);
  const mutate = async (run: () => Promise<unknown>) => { if (saving) return; setSaving(true); setError(''); try { await run(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setSaving(false); } };
  const save = () => mutate(async () => {
    // The existing metadata API requires a name even when only another field changes.
    // Use the latest name unless it was explicitly edited, never the mount-time snapshot.
    const patch: ModelMetadataPatch = { name: draft.name.trim() };
    if (changed.includes('architecture')) patch.architecture = draft.architecture || null;
    if (changed.includes('quantization')) patch.quantization = draft.quantization || null;
    if (changed.includes('context')) patch.contextWindow = draft.context.trim() ? Number(draft.context) : null;
    if (changed.includes('vision')) patch.vision = draft.vision === 'unknown' ? null : draft.vision === 'yes';
    if (changed.includes('deployment')) patch.deployment = draft.deployment;
    await window.electronAPI.providers.updateModel(source.id, model.id, patch);
    setEdits((pending) => {
      const next = { ...pending };
      for (const key of Object.keys(edits) as Array<keyof MetadataDraft>) {
        if (next[key] === edits[key]) delete next[key];
      }
      return next;
    });
  });
  return <details className="mt-4 border-t border-line pt-3">
    <summary className="cursor-pointer text-[11px] font-medium text-ink-2">Model information on this connection</summary>
    <fieldset disabled={saving} className="mt-3 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[10px] text-ink-3">Display name<input aria-label="Model display name" className={field} value={draft.name} onChange={(event) => change('name', event.target.value)} /></label>
        <label className="text-[10px] text-ink-3">Deployment<select aria-label="Model deployment" className={field} value={draft.deployment} onChange={(event) => change('deployment', event.target.value as ModelDeployment)}>{MODEL_DEPLOYMENTS.map((value) => <option key={value} value={value}>{deploymentLabel(value)}</option>)}</select></label>
        <label className="text-[10px] text-ink-3">Architecture<input aria-label="Model architecture" className={field} value={draft.architecture} onChange={(event) => change('architecture', event.target.value)} /></label>
        <label className="text-[10px] text-ink-3">Weight format<input aria-label="Model weight format" className={field} value={draft.quantization} onChange={(event) => change('quantization', event.target.value)} /></label>
        <label className="text-[10px] text-ink-3">Advertised context<input aria-label="Model advertised context" type="number" min={1} className={field} value={draft.context} onChange={(event) => change('context', event.target.value)} /></label>
        <label className="text-[10px] text-ink-3">Vision<select aria-label="Model vision" className={field} value={draft.vision} onChange={(event) => change('vision', event.target.value as MetadataDraft['vision'])}><option value="unknown">Unknown</option><option value="yes">Supported</option><option value="no">Not supported</option></select></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={!changed.length || !draft.name.trim()} onClick={() => void save()}><Save size={11} />Save model information</button>
        <button type="button" className={button} onClick={() => void mutate(() => window.electronAPI.providers.updateModel(source.id, model.id, { name: model.name, hidden: !model.hidden }))}>{model.hidden ? <Eye size={11} /> : <EyeOff size={11} />}{model.hidden ? 'Restore model' : 'Hide model'}</button>
        {model.manuallyDeclared && <button type="button" className={`${button} hover:text-danger`} onClick={() => setRemove(true)}><Trash2 size={11} />Remove declaration</button>}
      </div>
      {error && <p role="alert" className="text-[11px] text-danger">{error}</p>}
    </fieldset>
    {remove && <ConfirmDialog title="Remove this model declaration?" message={`Remove ${model.name || model.id} from ${source.name}? The connection and other models are kept.`} confirmLabel="Remove declaration" tone="danger" onCancel={() => setRemove(false)} onConfirm={() => { setRemove(false); void mutate(() => window.electronAPI.providers.removeModel(source.id, model.id)); }} />}
  </details>;
}

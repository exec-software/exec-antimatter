import { useEffect, useRef, useState } from 'react';
import type { ImageGenerationProfile } from '../../../../../src/api/imageGeneration';
import type { ProviderConfig } from '../../../types';
import { fieldClass, ImageField } from './ImageControls';

export function ImageProfileEditor({ profile, providers, save, onManageConnections, onSaved }: {
  profile: ImageGenerationProfile; providers: ProviderConfig[];
  save: (profile: ImageGenerationProfile) => Promise<ImageGenerationProfile>;
  onManageConnections: () => void; onSaved?: () => void;
}) {
  const [draft, setDraft] = useState(profile);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const baseline = useRef(JSON.stringify(profile));
  const [externalChange, setExternalChange] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const signature = JSON.stringify(profile);
  useEffect(() => {
    if (signature === baseline.current) { return; }
    if (!dirtyRef.current) { setDraft(profile); baseline.current = signature; setExternalChange(false); }
    else { setExternalChange(true); }
  }, [profile, signature]);
  const update = <K extends keyof ImageGenerationProfile>(key: K, value: ImageGenerationProfile[K]) => {
    dirtyRef.current = true; setDirty(true); setSaved(false); setDraft((current) => ({ ...current, [key]: value }));
  };
  const sources = providers.filter((source) => draft.adapter !== 'beholdd' || source.kind === 'beholdd');
  const missing = !!draft.sourceId && !sources.some((source) => source.id === draft.sourceId);
  const saveDraft = async () => {
    setWorking(true); setError(''); setSaved(false);
    try {
      const next = await save(draft);
      setDraft(next); baseline.current = JSON.stringify(next); dirtyRef.current = false; setDirty(false);
      setExternalChange(false); setSaved(true); onSaved?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'This image profile could not be saved.'); }
    finally { setWorking(false); }
  };
  return <form aria-label="Image model profile" className="space-y-3" onSubmit={(event) => { event.preventDefault(); void saveDraft(); }}>
    <fieldset disabled={working} className="space-y-3 disabled:opacity-60">
      <ImageField label="Runtime"><select aria-label="Image runtime" className={fieldClass} value={draft.adapter} onChange={(event) => update('adapter', event.target.value as ImageGenerationProfile['adapter'])}>
        <option value="beholdd">Beholdd</option><option value="openai">OpenAI-compatible image API</option>
      </select></ImageField>
      <ImageField label="Connection"><select aria-label="Image connection" className={fieldClass} value={draft.sourceId} onChange={(event) => update('sourceId', event.target.value)}>
        <option value="">Choose a connection</option>{missing && <option value={draft.sourceId}>Unavailable connection</option>}
        {sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
      </select></ImageField>
      {missing && <p role="alert" className="text-[11px] text-danger">The selected connection is unavailable. Choose a connection or restore it in settings.</p>}
      <button type="button" onClick={onManageConnections} className="text-[11px] text-primary hover:underline">Manage image connections</button>
      <ImageField label="Model"><input aria-label="Image model" className={fieldClass} value={draft.model} maxLength={200} onChange={(event) => update('model', event.target.value)} /></ImageField>
      <div className="grid grid-cols-2 gap-2">{(['width', 'height'] as const).map((key) => <ImageField key={key} label={key === 'width' ? 'Width' : 'Height'}><input aria-label={`Generated image ${key}`} type="number" min={256} max={1536} step={16} className={fieldClass} value={Number.isFinite(draft[key]) ? draft[key] : ''} onChange={(event) => update(key, event.target.valueAsNumber)} /></ImageField>)}</div>
      {draft.adapter === 'beholdd' && <ImageField label="Sampling steps"><input aria-label="Image sampling steps" className={fieldClass} type="number" min={2} max={20} value={Number.isFinite(draft.steps) ? draft.steps : ''} onChange={(event) => update('steps', event.target.valueAsNumber)} /></ImageField>}
    </fieldset>
    {externalChange && <div className="space-y-1 text-[11px] text-warning"><p>This profile changed elsewhere. Your draft is preserved.</p><button type="button" className="underline" disabled={working} onClick={() => { setDraft(profile); baseline.current = signature; dirtyRef.current = false; setDirty(false); setExternalChange(false); }}>Reload saved image profile</button></div>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex flex-wrap items-center gap-2"><button type="submit" aria-label="Save image profile" disabled={working || missing || !draft.model.trim()} className="rounded border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs text-primary disabled:opacity-40">{working ? 'Saving…' : 'Save image profile'}</button><span role="status" className="text-[10px] text-ink-3">{dirty ? 'Unsaved changes' : saved ? 'Saved' : ''}</span></div>
  </form>;
}

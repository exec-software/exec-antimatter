import { useEffect, useRef, useState } from 'react';
import { AUDIO_GENERATION_LABELS, type AudioGenerationProfile } from '../../../../../src/api/audioGeneration';
import type { ProviderConfig } from '../../../types';
import { AudioField, fieldClass } from './AudioControls';

export function AudioProfileEditor({ profile, providers, save, onManageConnections, onSaved }: {
  profile: AudioGenerationProfile; providers: ProviderConfig[];
  save(profile: AudioGenerationProfile): Promise<AudioGenerationProfile>;
  onManageConnections(): void; onSaved?(): void;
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
  const update = <K extends keyof AudioGenerationProfile>(key: K, value: AudioGenerationProfile[K]) => {
    dirtyRef.current = true; setDirty(true); setSaved(false); setDraft((current) => ({ ...current, [key]: value }));
  };
  const sources = providers.filter((source) => source.kind === 'beholdd');
  const missing = !!draft.sourceId && !sources.some((source) => source.id === draft.sourceId);
  const label = AUDIO_GENERATION_LABELS[profile.kind];
  const saveDraft = async () => {
    setWorking(true); setError(''); setSaved(false);
    try {
      const next = await save(draft);
      setDraft(next); baseline.current = JSON.stringify(next); dirtyRef.current = false; setDirty(false);
      setExternalChange(false); setSaved(true); onSaved?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'This audio profile could not be saved.'); }
    finally { setWorking(false); }
  };
  return <form aria-label={`${label} model profile`} className="space-y-3" onSubmit={(event) => { event.preventDefault(); void saveDraft(); }}>
    <fieldset disabled={working} className="space-y-3 disabled:opacity-60">
      <AudioField label="Beholdd connection"><select aria-label={`${label} connection`} className={fieldClass} value={draft.sourceId} onChange={(event) => update('sourceId', event.target.value)}>
        <option value="">Choose a connection</option>{missing && <option value={draft.sourceId}>Unavailable connection</option>}
        {sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
      </select></AudioField>
      {missing && <p role="alert" className="text-[11px] text-danger">This connection is unavailable. Choose a connection or restore it in settings.</p>}
      <button type="button" onClick={onManageConnections} className="text-[11px] text-primary hover:underline">Manage audio connections</button>
      <AudioField label="Model"><input aria-label={`${label} model`} className={fieldClass} value={draft.model} maxLength={200} onChange={(event) => update('model', event.target.value)} /></AudioField>
      {draft.kind !== 'speech' ? <div className="grid grid-cols-2 gap-2">
        <AudioField label="Length (seconds)"><input aria-label={`${label} length`} type="number" min={draft.kind === 'music' ? 10 : 1} max={draft.kind === 'music' ? 120 : 30} step={1} className={fieldClass} value={Number.isFinite(draft.seconds) ? draft.seconds : ''} onChange={(event) => update('seconds', event.target.valueAsNumber)} /></AudioField>
        <AudioField label="Sampling steps"><input aria-label={`${label} steps`} type="number" min={1} max={draft.kind === 'music' ? 20 : 100} step={1} className={fieldClass} value={Number.isFinite(draft.steps) ? draft.steps : ''} onChange={(event) => update('steps', event.target.valueAsNumber)} /></AudioField>
      </div> : <AudioField label="Voice"><select aria-label="Speech voice" className={fieldClass} value={draft.voice} onChange={(event) => update('voice', event.target.value)}>
        {!['af_heart', 'am_michael', 'bf_emma', 'bm_george'].includes(draft.voice) && <option value={draft.voice}>{draft.voice || 'Choose a voice'}</option>}
        <option value="af_heart">Heart · American English</option><option value="am_michael">Michael · American English</option><option value="bf_emma">Emma · British English</option><option value="bm_george">George · British English</option>
      </select></AudioField>}
    </fieldset>
    {externalChange && <div className="space-y-1 text-[11px] text-warning"><p>This profile changed elsewhere. Your draft is preserved.</p><button type="button" className="underline" disabled={working} onClick={() => { setDraft(profile); baseline.current = signature; dirtyRef.current = false; setDirty(false); setExternalChange(false); }}>Reload saved audio profile</button></div>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex flex-wrap items-center gap-2"><button type="submit" aria-label={`Save ${label.toLowerCase()} profile`} disabled={working || missing || !draft.model.trim()} className="rounded border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs text-primary disabled:opacity-40">{working ? 'Saving…' : 'Save profile'}</button><span role="status" className="text-[10px] text-ink-3">{dirty ? 'Unsaved changes' : saved ? 'Saved' : ''}</span></div>
  </form>;
}

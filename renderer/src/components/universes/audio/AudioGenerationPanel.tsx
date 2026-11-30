import { useEffect, useState } from 'react';
import { Loader2, Settings2, Sparkles, Square } from 'lucide-react';
import { AUDIO_GENERATION_KINDS, AUDIO_GENERATION_LABELS, type AudioGenerationKind } from '../../../../../src/api/audioGeneration';
import type { AudioDocumentView } from '../../../../../src/api/audioEditor';
import type { ProviderConfig } from '../../../types';
import { formatElapsedMilliseconds } from '../../../lib/duration';
import { AudioProfileEditor } from './AudioProfileEditor';
import { useAudioGeneration } from './useAudioGeneration';
import { AudioField, fieldClass } from './AudioControls';
import { audioTime } from './audioEngine';

export function AudioGenerationPanel({ view, placement, onManageConnections }: {
  view: AudioDocumentView; placement: { trackId: string | null; start: number };
  onManageConnections(): void;
}) {
  const generation = useAudioGeneration();
  const { state } = generation;
  const [sources, setSources] = useState<ProviderConfig[]>([]);
  const [kind, setKind] = useState<AudioGenerationKind>('music');
  const [prompts, setPrompts] = useState<Record<AudioGenerationKind, string>>({ music: '', effects: '', speech: '' });
  const [seed, setSeed] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [useTempo, setUseTempo] = useState(true);
  const [configure, setConfigure] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let mounted = true;
    let epoch = 0;
    const refresh = async () => {
      const request = ++epoch;
      try { const next = await window.electronAPI.providers.list(); if (mounted && epoch === request) { setSources(next); } }
      catch { if (mounted) { setError('Could not load audio connections.'); } }
    };
    void refresh();
    const unsubscribe = window.electronAPI.onProvidersChanged?.(() => { void refresh(); });
    return () => { mounted = false; unsubscribe?.(); };
  }, []);
  const profile = state?.profiles[kind];
  const active = state?.jobs.find((job) => job.state === 'running');
  useEffect(() => {
    if (!active) { return; }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active?.id]);
  const jobs = state?.jobs.filter((job) => job.request.documentId === view.document.id).slice(0, 4) ?? [];
  const track = view.document.tracks.find((item) => item.id === placement.trackId);
  const compatibleTempo = view.document.tempo >= 30 && view.document.tempo <= 300;
  const attempt = async (operation: () => Promise<unknown>) => {
    setWorking(true); setError('');
    try { await operation(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Audio generation failed.'); }
    finally { setWorking(false); }
  };
  return <section aria-label="Generate audio" className="space-y-3 p-3">
    <div className="flex items-center gap-2 text-xs text-ink"><Sparkles size={14} className="text-primary" /><span className="flex-1 font-medium">Generate audio</span><button type="button" aria-label="Configure audio model" aria-expanded={configure || !profile?.sourceId} onClick={() => setConfigure(!configure)} className="rounded p-1 hover:bg-surface-3"><Settings2 size={14} /></button></div>
    <div className="flex gap-1" role="tablist" aria-label="Audio generation type">{AUDIO_GENERATION_KINDS.map((value) => <button key={value} type="button" role="tab" aria-selected={value === kind} onClick={() => { setKind(value); setError(''); }} className={`flex-1 rounded px-1 py-1.5 text-[10px] ${value === kind ? 'bg-primary/15 text-primary' : 'text-ink-3 hover:bg-surface-3'}`}>{AUDIO_GENERATION_LABELS[value]}</button>)}</div>
    {state && AUDIO_GENERATION_KINDS.map((value) => <div key={value} hidden={value !== kind || (!configure && !!state.profiles[value].sourceId)} className="border-y border-line py-3">
      <AudioProfileEditor profile={state.profiles[value]} providers={sources} save={generation.configure} onManageConnections={onManageConnections} onSaved={() => setConfigure(false)} />
    </div>)}
    <AudioField label={kind === 'speech' ? 'Script' : 'Prompt'}><textarea aria-label="Audio generation prompt" spellCheck rows={5} maxLength={4000} className={`${fieldClass} resize-y`} placeholder={kind === 'music' ? 'Warm analog synths, a steady bass line, instrumental…' : kind === 'effects' ? 'Rain on a metal roof, distant thunder…' : 'Enter the words you want spoken…'} value={prompts[kind]} onChange={(event) => setPrompts((current) => ({ ...current, [kind]: event.target.value }))} /></AudioField>
    {kind === 'music' && <>
      <AudioField label="Lyrics · optional"><textarea aria-label="Music lyrics" spellCheck rows={3} maxLength={4096} className={`${fieldClass} resize-y`} value={lyrics} placeholder="Leave blank for instrumental music" onChange={(event) => setLyrics(event.target.value)} /></AudioField>
      <label className="flex items-center gap-2 text-[11px] text-ink-2"><input type="checkbox" checked={useTempo && compatibleTempo} disabled={!compatibleTempo} onChange={(event) => setUseTempo(event.target.checked)} />Use session tempo · {view.document.tempo} BPM</label>
      {!compatibleTempo && <p className="text-[10px] text-ink-3">This model accepts 30–300 BPM. The prompt will guide its tempo for this session.</p>}
    </>}
    {kind !== 'speech' && <AudioField label="Seed · optional"><input aria-label="Audio seed" className={fieldClass} inputMode="numeric" placeholder="Random" value={seed} onChange={(event) => setSeed(event.target.value)} /></AudioField>}
    <p className="text-[11px] text-ink-3">{track ? `Insert on ${track.name} at ${audioTime(placement.start)}.` : 'Add or select a track to receive the generated clip.'}</p>
    <button type="button" aria-label="Generate audio clip" disabled={working || !!active || !track || !prompts[kind].trim() || !profile?.sourceId} className="flex w-full items-center justify-center gap-2 rounded bg-primary px-3 py-2 text-xs text-white disabled:opacity-40" onClick={() => void attempt(async () => {
      if (!track) { throw new Error('Choose a destination track.'); }
      if (kind !== 'speech' && seed && (!/^\d+$/.test(seed) || Number(seed) > 0xffffffff)) { throw new Error('Seed must be a whole number from 0 to 4,294,967,295, or blank.'); }
      await generation.perform(() => window.electronAPI.audioGeneration.start({ documentId: view.document.id, kind, trackId: track.id, start: placement.start, prompt: prompts[kind],
        ...(kind !== 'speech' && seed ? { seed: Number(seed) } : {}),
        ...(kind === 'music' && useTempo && compatibleTempo ? { bpm: view.document.tempo } : {}), ...(kind === 'music' && lyrics.trim() ? { lyrics } : {}),
      }));
    })}><Sparkles size={14} />Generate clip</button>
    {active && <div className="space-y-1 text-[11px] text-ink-2"><div className="flex items-center gap-2"><Loader2 size={13} className="animate-spin" /><span className="flex-1 capitalize">{active.phase.replaceAll('_', ' ')}</span><span className="text-ink-3">{formatElapsedMilliseconds(now - Date.parse(active.createdAt))}</span><button type="button" aria-label="Cancel audio generation" onClick={() => void attempt(() => generation.perform(() => window.electronAPI.audioGeneration.cancel(active.id)))} className="rounded p-1 hover:bg-surface-3"><Square size={12} /></button></div><progress className="h-1 w-full accent-primary" max={100} value={active.progress} />{active.phase === 'loading' && <p className="text-ink-3">The first model load can take a few minutes.</p>}{active.request.documentId !== view.document.id && <p className="text-ink-3">Generating for another audio session.</p>}</div>}
    {(error || generation.error) && <p role="alert" className="text-xs text-danger">{error || generation.error}</p>}
    {jobs.filter((job) => job.state !== 'running').map((job) => <div key={job.id} className="border-t border-line pt-2 text-[11px]"><p className="truncate text-ink-2" title={job.request.prompt}>{AUDIO_GENERATION_LABELS[job.request.kind]} · {job.request.prompt}</p><p className={job.state === 'failed' ? 'text-danger' : 'text-ink-3'}>{job.error || (job.state === 'completed' ? `Clip added${job.seconds ? ` · ${job.seconds.toFixed(1)}s` : ''}${job.seed !== undefined ? ` · seed ${job.seed}` : ''}` : 'Cancelled')}</p></div>)}
  </section>;
}

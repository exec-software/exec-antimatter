import { useEffect, useRef, useState } from 'react';
import { Loader2, Settings2, Sparkles, Square } from 'lucide-react';
import type { ImageDocumentView } from '../../../../../src/api/imageEditor';
import { ImageProfileEditor } from './ImageProfileEditor';
import { useImageGeneration } from './useImageGeneration';
import type { ProviderConfig } from '../../../types';

const field = 'w-full rounded border border-line bg-surface px-2 py-1.5 text-xs text-ink focus:border-primary focus:outline-none';

export function ImageGenerationPanel({ view, onManageConnections }: {
  view: ImageDocumentView;
  onManageConnections(): void;
}) {
  const generation = useImageGeneration();
  const { state } = generation;
  const [sources, setSources] = useState<ProviderConfig[]>([]);
  const [prompt, setPrompt] = useState('');
  const [seed, setSeed] = useState('');
  const [configure, setConfigure] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const initialized = useRef(false);
  useEffect(() => {
    if (state && !initialized.current) { initialized.current = true; setConfigure(!state.profile.sourceId); }
  }, [state]);
  useEffect(() => {
    let mounted = true;
    let sourceEpoch = 0;
    const refreshSources = async () => {
      const request = ++sourceEpoch;
      try {
        const next = await window.electronAPI.providers.list();
        if (mounted && request === sourceEpoch) { setSources(next); }
      } catch (cause) { if (mounted) { setError(String(cause)); } }
    };
    void refreshSources();
    const unsubscribeSources = window.electronAPI.onProvidersChanged?.(() => { void refreshSources(); });
    return () => { mounted = false; unsubscribeSources?.(); };
  }, []);
  const active = state?.jobs.find((job) => job.state === 'running');
  const jobs = state?.jobs.filter((job) => job.documentId === view.document.id).slice(0, 4) ?? [];
  const attempt = async (work: () => Promise<unknown>) => {
    setWorking(true); setError('');
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  };
  return <section className="space-y-3 p-3" aria-label="Image generation">
    <div className="flex items-center gap-2 text-xs text-ink"><Sparkles size={14} className="text-primary" />
      <span className="flex-1 font-medium">Generate a layer</span>
      <button type="button" aria-label="Configure image model" aria-expanded={configure} onClick={() => setConfigure(!configure)} className="rounded p-1 hover:bg-surface-3"><Settings2 size={14} /></button>
    </div>
    <p className="text-[11px] leading-relaxed text-ink-3">Describe an image. The result becomes a new layer; your existing work stays editable.</p>
    {state && <div hidden={!configure} className="space-y-2 border-y border-line py-3">
      <ImageProfileEditor profile={state.profile} providers={sources} save={generation.configure} onManageConnections={onManageConnections} onSaved={() => setConfigure(false)} />
    </div>}
    <label className="block text-[11px] text-ink-2">Prompt<textarea aria-label="Image prompt" spellCheck rows={5} className={`${field} mt-1 resize-y`} placeholder="A misty mountain lake at sunrise…" value={prompt} maxLength={state?.profile.adapter === 'beholdd' ? 4000 : 16000} onChange={(event) => setPrompt(event.target.value)} /></label>
    {state?.profile.adapter === 'beholdd' && <label className="block text-[11px] text-ink-2">Seed <span className="text-ink-3">· optional</span><input aria-label="Image seed" className={`${field} mt-1`} inputMode="numeric" placeholder="Random" value={seed} onChange={(event) => setSeed(event.target.value)} /></label>}
    <button type="button" aria-label="Generate image" disabled={working || !!active || !prompt.trim() || !state?.profile.sourceId} onClick={() => void attempt(async () => {
      if (seed && !/^\d+$/.test(seed)) { throw new Error('Seed must be a positive whole number or blank.'); }
      await generation.perform(() => window.electronAPI.imageGeneration.start({ documentId: view.document.id, prompt, ...(seed ? { seed: Number(seed) } : {}) }));
    })} className="flex w-full items-center justify-center gap-2 rounded bg-primary px-3 py-2 text-xs text-white disabled:opacity-40"><Sparkles size={14} />Generate</button>
    {active && <div className="space-y-1 text-[11px] text-ink-2">
      <div className="flex items-center gap-2"><Loader2 size={13} className="animate-spin" /><span className="flex-1 capitalize">{active.phase.replaceAll('_', ' ')}</span><button type="button" aria-label="Cancel image generation" onClick={() => void attempt(() => generation.perform(() => window.electronAPI.imageGeneration.cancel(active.id)))} className="rounded p-1 hover:bg-surface-3"><Square size={12} /></button></div>
      {active.documentId !== view.document.id && <p className="text-ink-3">Generating for another image document.</p>}
      <progress className="h-1 w-full accent-primary" max={100} value={active.progress} />
    </div>}
    {(error || generation.error) && <p role="alert" className="text-xs text-danger">{error || generation.error}</p>}
    {jobs.filter((job) => job.state !== 'running').map((job) => <div key={job.id} className="border-t border-line pt-2 text-[11px]">
      <p className="truncate text-ink-2" title={job.prompt}>{job.prompt}</p><p className={job.state === 'failed' ? 'text-danger' : 'text-ink-3'}>{job.error || (job.state === 'completed' ? `Added as a layer${job.seed !== undefined ? ` · seed ${job.seed}` : ''}` : 'Cancelled')}</p>
    </div>)}
  </section>;
}

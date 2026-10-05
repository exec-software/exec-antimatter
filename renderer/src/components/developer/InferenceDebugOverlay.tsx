import { useEffect, useState } from 'react';
import { Activity, Copy, X } from 'lucide-react';
import type { InferenceMetricsEvent } from '../../lib/inferenceMetrics';

interface Props {
  events: InferenceMetricsEvent[];
  active: boolean;
  sourceName?: string;
  onClose(): void;
}

const count = (value?: number): string => value === undefined ? '—' : value.toLocaleString();
const duration = (value?: number): string => value === undefined ? '—' : value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(2)} s`;
const rate = (value?: number): string => value === undefined ? '—' : `${value.toFixed(1)} tok/s`;

/** Server counters are shown only when reported; browser latency never stands in for prefill. */
export function InferenceDebugOverlay({ events, active, sourceName, onClose }: Props) {
  const [selectedRound, setSelectedRound] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const runId = events[0]?.id;
  useEffect(() => { setSelectedRound(null); setCopied(false); }, [runId]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [active]);
  const event = events.find((entry) => entry.round === selectedRound) ?? events[events.length - 1];
  const metrics = event?.metrics;
  const elapsed = metrics ? (active && metrics.phase !== 'complete'
    ? Math.max(metrics.requestDurationMs, now - metrics.requestStartedAt) : metrics.requestDurationMs) : undefined;
  const rows = [
    ['Observed TTFT', duration(metrics?.firstTokenMs)],
    ['Request time', duration(elapsed)],
    ['Prefill time', duration(metrics?.promptMs)],
    ['Prefill speed', rate(metrics?.promptTokensPerSecond)],
    ['Decode time', duration(metrics?.decodeMs)],
    ['Decode speed', rate(metrics?.decodeTokensPerSecond)],
    ['Input tokens', count(metrics?.promptTokens)],
    ['Prefill tokens', count(metrics?.prefillTokens)],
    ['Output tokens', count(metrics?.completionTokens)],
    ['Cached input', count(metrics?.cachedPromptTokens)],
    ['Reasoning tokens', count(metrics?.reasoningTokens)],
  ];
  return <aside aria-label="Inference debug overlay" className="absolute bottom-4 right-4 z-40 max-h-[70%] w-[340px] max-w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-line bg-surface-2 p-3 shadow-2xl">
    <header className="flex items-center gap-2">
      <Activity size={14} className="text-accent" />
      <h2 className="flex-1 text-xs font-semibold text-ink">Inference debug</h2>
      <button type="button" disabled={!events.length} aria-label="Copy inference diagnostics" title="Copy timings as JSON" className="rounded p-1 text-ink-3 hover:text-ink disabled:opacity-40" onClick={() => {
        setCopyError('');
        void navigator.clipboard.writeText(JSON.stringify(events, null, 2)).then(() => setCopied(true))
          .catch(() => setCopyError('Could not copy diagnostics.'));
      }}><Copy size={13} /></button>
      <button type="button" onClick={onClose} aria-label="Close inference debug overlay" className="rounded p-1 text-ink-3 hover:text-ink"><X size={14} /></button>
    </header>
    {event ? <>
      <p className="mt-2 truncate text-[11px] text-ink-2" title={`${sourceName ?? event.providerId} / ${event.model}`}>{sourceName ?? event.providerId} · {event.model}</p>
      <div className="mt-2 flex items-center gap-2 text-[10px] text-ink-3">
        <label className="flex flex-1 items-center gap-2">Request
          <select aria-label="Inference request" className="min-w-0 rounded border border-line bg-surface px-1 py-0.5 text-ink" value={selectedRound ?? 'latest'} onChange={(e) => setSelectedRound(e.target.value === 'latest' ? null : Number(e.target.value))}>
            <option value="latest">Latest ({events[events.length - 1].round})</option>
            {events.map((entry) => <option key={entry.round} value={entry.round}>{entry.round}</option>)}
          </select>
        </label>
        <span>{metrics?.phase === 'complete' ? 'Complete' : active ? metrics?.phase === 'started' ? 'Waiting' : 'Streaming' : 'Interrupted'}</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-y border-line py-3 text-[11px] tabular-nums">
        {rows.map(([label, value]) => <div key={label}><dt className="text-ink-3">{label}</dt><dd className="mt-0.5 font-mono text-ink">{value}</dd></div>)}
      </dl>
      <p className="mt-2 text-[10px] leading-4 text-ink-3">TTFT measures the first received {metrics?.firstTokenKind ?? 'text, reasoning, or tool'} fragment. Prefill, decode, and token counts come from the server; — means unreported. Each tool-loop request is measured separately.</p>
    </> : <p className="mt-3 text-xs leading-5 text-ink-3">Send a message to see inference timings for this conversation.</p>}
    {(copied || copyError) && <p role="status" className={`mt-2 text-[10px] ${copyError ? 'text-danger' : 'text-accent'}`}>{copyError || 'Diagnostics copied.'}</p>}
  </aside>;
}

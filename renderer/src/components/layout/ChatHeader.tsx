import { useEffect, useState } from 'react';
import { Gauge, Layers, Timer } from 'lucide-react';
import { estimateTokens } from '../../lib/telemetry';
import type { ContextReport, StreamStats, ViewMode } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';
import { ViewModeSwitch } from './ViewModeSwitch';

interface Props {
  stats: StreamStats;
  sessionStartedAt: number;
  error: string;
  /** The window as it stood for the last turn; null before anything has been sent. */
  context: ContextReport | null;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
}

const PHASE_LABEL = {
  idle: 'Ready',
  thinking: 'Thinking',
  streaming: 'Working',
  done: 'Done',
  error: 'Failed',
} as const;

const PHASE_CLASS = {
  idle: 'text-ink-3',
  thinking: 'shimmer-text',
  streaming: 'shimmer-text-accent',
  done: 'text-ink-2',
  error: 'text-danger',
} as const;

const formatDuration = (milliseconds: number) => {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
};

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Thousands, because a context window in full digits is unreadable at this size. */
const thousands = (tokens: number) => (tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens));

const SOURCE_NOTE: Record<ContextReport['contextSource'], string> = {
  override: 'set by you',
  server: 'reported by the source',
  known: "the model's published window — not confirmed by this server",
  default: 'a conservative default; no window was reported or recognised',
};

export function ChatHeader({ stats, sessionStartedAt, error, context, viewMode, onChangeViewMode }: Props) {
  const active = stats.phase === 'thinking' || stats.phase === 'streaming';
  const now = useNow(active ? 100 : 1000);

  const tokens = estimateTokens(stats.chunks, stats.chars);
  const generationEnd = stats.phase === 'streaming' ? now : stats.lastTokenAt;
  const generationSeconds = stats.firstTokenAt ? (generationEnd - stats.firstTokenAt) / 1000 : 0;
  const rate = generationSeconds >= 0.25 ? tokens / generationSeconds : null;
  const turnSeconds = stats.startedAt ? ((active ? now : stats.finishedAt) - stats.startedAt) / 1000 : 0;

  const rateText = rate === null ? '—' : rate >= 100 ? String(Math.round(rate)) : rate.toFixed(1);
  const rateTitle = stats.firstTokenAt
    ? `≈${tokens} tokens · first token after ${((stats.firstTokenAt - stats.startedAt) / 1000).toFixed(1)}s`
    : 'Tokens per second for the latest reply';

  return (
    <header className="border-b border-line bg-surface-2 px-4 py-2.5">
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
        <AtomIndicator phase={stats.phase} size={24} />
        <h1 className="sr-only">Antimatter</h1>
        <span className="flex min-w-[112px] items-baseline gap-1.5 text-xs font-medium tabular-nums">
          <span role="status" className={PHASE_CLASS[stats.phase]}>
            {PHASE_LABEL[stats.phase]}
          </span>
          {stats.phase !== 'idle' && stats.phase !== 'error' && (
            <span className="text-ink-3">{turnSeconds.toFixed(1)}s</span>
          )}
        </span>
        <span aria-hidden="true" className="h-4 w-px bg-line" />
        <span className="flex items-center gap-1.5 text-xs tabular-nums text-ink" title={rateTitle}>
          <Gauge size={13} className={stats.phase === 'streaming' ? 'text-accent' : 'text-ink-3'} />
          {rateText}
          <span className="text-ink-3">tok/s</span>
        </span>
        <span className="flex items-center gap-1.5 text-xs tabular-nums text-ink" title="Session time">
          <Timer size={13} className="text-ink-3" />
          {formatDuration(now - sessionStartedAt)}
        </span>
        {context && (
          <span
            className="flex items-center gap-1.5 text-xs tabular-nums text-ink"
            title={
              `${context.estimatedTokens.toLocaleString()} of ~${context.budgetTokens.toLocaleString()} prompt tokens used, ` +
              `in a ${context.contextTokens.toLocaleString()}-token window (${SOURCE_NOTE[context.contextSource]}). ` +
              `Replies are capped at ${context.maxOutputTokens.toLocaleString()} tokens. Counts are estimated from text length.`
            }
          >
            <Layers size={13} className={context.compacted > 0 ? 'text-primary' : 'text-ink-3'} />
            {thousands(context.estimatedTokens)}
            <span className="text-ink-3">/ {thousands(context.contextTokens)}</span>
            {context.compacted > 0 && (
              <span className="text-primary">
                · {context.compacted} {context.summarized ? 'summarized' : 'dropped'}
              </span>
            )}
          </span>
        )}
        <ViewModeSwitch value={viewMode} onChange={onChangeViewMode} />
      </div>

      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </header>
  );
}

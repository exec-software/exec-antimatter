import { useEffect, useState } from 'react';
import { Gauge, Layers, Timer, Waves } from 'lucide-react';
import { formatElapsedMilliseconds, formatElapsedSeconds } from '../../lib/duration';
import { isBundledCpuSource } from '../../lib/inferenceUx';
import { estimateTokens } from '../../lib/telemetry';
import type { ContextReport, ProviderConfig, StreamStats, ViewMode } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';
import { CarbonBadge } from '../chat/CarbonBadge';
import { ViewModeSwitch } from './ViewModeSwitch';

interface Props {
  stats: StreamStats;
  sessionStartedAt: number;
  error: string;
  /** The window as it stood for the last turn; null before anything has been sent. */
  context: ContextReport | null;
  /** The open conversation, for the carbon badge. */
  thread: { id: string; title: string } | null;
  /** The source handling the current turn, used only for honest performance guidance. */
  source: ProviderConfig | null;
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

export function ChatHeader({ stats, sessionStartedAt, error, context, thread, source, viewMode, onChangeViewMode }: Props) {
  const active = stats.phase === 'thinking' || stats.phase === 'streaming';
  const now = useNow(active ? 100 : 1000);

  const tokens = estimateTokens(stats.chunks, stats.chars);
  const generationEnd = stats.phase === 'streaming' ? now : stats.lastTokenAt;
  const generationSeconds = stats.firstTokenAt ? (generationEnd - stats.firstTokenAt) / 1000 : 0;
  const rate = generationSeconds >= 0.25 ? tokens / generationSeconds : null;
  const turnSeconds = stats.startedAt ? ((active ? now : stats.finishedAt) - stats.startedAt) / 1000 : 0;

  const rateText = rate === null ? '—' : rate >= 100 ? String(Math.round(rate)) : rate.toFixed(1);

  /**
   * Seconds since the source last said anything at all — a token, or just a keepalive. While a
   * model builds a tool call it prints nothing for minutes, and this is the difference between
   * a turn that is working and one that has died.
   */
  const silentFor = active && stats.lastAliveAt ? (now - stats.lastAliveAt) / 1000 : null;
  const recentlyAlive = silentFor !== null && silentFor < 20;
  const phaseLabel =
    stats.phase === 'thinking'
      ? recentlyAlive
        ? 'Source working'
        : stats.lastAliveAt
          ? 'Waiting'
          : 'Connecting'
      : PHASE_LABEL[stats.phase];
  const slowBundledTurn =
    stats.phase === 'thinking' && turnSeconds >= 60 && !!source && isBundledCpuSource(source);
  const rateTitle = stats.firstTokenAt
    ? `≈${tokens} tokens · first token after ${formatElapsedSeconds((stats.firstTokenAt - stats.startedAt) / 1000)}`
    : 'Tokens per second for the latest reply';

  return (
    <header className="border-b border-line bg-surface-2 px-4 py-2.5">
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1">
        <AtomIndicator phase={stats.phase} size={24} />
        <h1 className="sr-only">Antimatter</h1>
        <span className="flex min-w-[112px] items-baseline gap-1.5 text-xs font-medium tabular-nums">
          <span role="status" className={PHASE_CLASS[stats.phase]}>
            {phaseLabel}
          </span>
          {stats.phase !== 'idle' && stats.phase !== 'error' && (
            <span className="text-ink-3">{formatElapsedSeconds(turnSeconds)}</span>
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
          {formatElapsedMilliseconds(now - sessionStartedAt)}
        </span>
        {silentFor !== null && !stats.firstTokenAt && (
          <span
            className="flex items-center gap-1.5 text-xs tabular-nums text-ink"
            title={
              silentFor < 20
                ? 'The source answered within the last few seconds — it is working, it just has nothing to print yet. A model building a tool call stays silent until the whole call is complete.'
                : 'Nothing from the source recently. It may still be working, or it may be gone.'
            }
          >
            <Waves size={13} className={silentFor < 20 ? 'text-accent' : 'text-danger'} />
            {silentFor < 20 ? 'alive' : `quiet ${formatElapsedSeconds(silentFor)}`}
          </span>
        )}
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
        {thread && <CarbonBadge threadId={thread.id} title={thread.title} />}
        <ViewModeSwitch value={viewMode} onChange={onChangeViewMode} />
      </div>

      {slowBundledTurn && (
        <p className="mt-2 text-[11px] text-ink-3">
          Bundled CPU inference can take minutes before showing output. Beholdd validates a complete tool call before
          revealing it; {recentlyAlive ? 'the source is still sending heartbeats.' : 'watch the heartbeat indicator above.'}
        </p>
      )}

      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </header>
  );
}

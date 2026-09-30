import { useEffect, useState } from 'react';
import { AtomIndicator } from './AtomIndicator';

interface Props {
  /** The source's display name, as configured. */
  sourceName: string;
  /** The model the conversation is pointed at. */
  modelId: string;
  /** The server's own words, when it gave any. Never a phrase invented here. */
  detail?: string;
  /** When the source was first seen loading, so a quarter-hour wait never reads as a hang. */
  since: number;
}

const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** The clock lives here rather than in App, which would otherwise re-render once a second. */
function useElapsed(since: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return now - since;
}

/**
 * Holds the window shut while a source is still loading its model.
 *
 * Deliberately not dismissible. A striped host answers `/health` with "Loading model" for as long
 * as it is pulling weights across the network, and a turn sent into that window does not simply
 * fail: it takes a slot, reaches for a peer that has not finished, and aborts the host. The load
 * then starts again from nothing, which on a 237 GiB checkpoint is another quarter of an hour.
 * A warning someone can click past is not worth the fifteen minutes it costs when they do.
 *
 * It clears itself. The readiness poll behind it only ever reports `loading` for a server that
 * said so in those words — a host that dies mid-load reads as `unreachable` and the overlay
 * lifts, because someone whose machine just fell over needs their app more than ever.
 */
export function SourceLoadingOverlay({ sourceName, modelId, detail, since }: Props) {
  const elapsedMs = useElapsed(since);

  return (
    <div
      role="status"
      aria-live="polite"
      // Nothing beneath this is reachable: not the composer, not the model picker, not a tool
      // window left open behind it.
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-0/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm overflow-hidden rounded-xl border border-line bg-surface-2 p-6 text-center shadow-2xl shadow-black/60">
        <div className="flex justify-center text-primary">
          <AtomIndicator phase="thinking" size={96} />
        </div>

        <h2 className="mt-5 text-sm font-semibold text-ink">Loading {modelId}</h2>
        <p className="mt-1 text-xs leading-relaxed text-ink-2">{sourceName}</p>

        {detail && (
          <p className="mt-3 rounded-lg bg-surface-3 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-3">
            {detail}
          </p>
        )}

        <p className="mt-4 text-xs leading-relaxed text-ink-3">
          Sending now would abort the load and start it over. This clears itself the moment the
          source is ready.
        </p>

        <p className="mt-3 font-mono text-xs tabular-nums text-ink-3" aria-label="Time elapsed">
          {clock(elapsedMs)}
        </p>
      </div>
    </div>
  );
}

/**
 * The idle view: Android's always-on display, for a window.
 *
 * On Anomalous the page is the desktop. In Antimatter it is a window, so the same thing becomes a
 * screensaver: after a while of nothing, the page recedes and the time comes forward. Touch
 * anything and the desktop is back exactly as it was -- this draws over the page and never changes
 * it, so there is nothing to restore.
 *
 * What AOD actually does, and what is copied here:
 *   - almost nothing is lit. The page is still there, at a few percent, so the shape of your own
 *     arrangement is recognisable without being readable.
 *   - the time is the content, not an overlay on content.
 *   - it drifts. A desktop left on overnight would otherwise burn the same pixels for eight
 *     hours, and the few pixels AOD lights are the worst case for that.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { storedUnderEitherName } from './renamed';
import { DEFAULT_IDENTITY, Identity } from './Identity';

/** How long of nothing before the page recedes. Overridable while we find out what feels right. */
export const IDLE_SECONDS_KEY = 'antimatter.lambda.idleSeconds';
const DEFAULT_IDLE_SECONDS = 300;
/** How far the clock wanders, as a fraction of the window, and how often it moves. */
const DRIFT = 0.06;
const DRIFT_EVERY_MS = 60_000;

export function idleSeconds(): number {
  try {
    const stored = Number(storedUnderEitherName(IDLE_SECONDS_KEY));
    // Zero or less switches it off; anything unparseable is simply not a setting.
    if (Number.isFinite(stored) && stored !== 0) return stored;
  } catch { /* fall through to the default */ }
  return DEFAULT_IDLE_SECONDS;
}

/**
 * True once nothing has happened for `seconds`.
 *
 * The listeners are passive and on the window, so this costs nothing while you work and does not
 * interfere with anything that is already handling the same events.
 */
export function useIdle(seconds: number): boolean {
  const [idle, setIdle] = useState(false);
  const timer = useRef<number>();

  useEffect(() => {
    if (seconds <= 0) return;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setIdle(true), seconds * 1000);
    };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus'] as const;
    for (const event of events) window.addEventListener(event, wake, { passive: true });
    wake();
    return () => {
      window.clearTimeout(timer.current);
      for (const event of events) window.removeEventListener(event, wake);
    };
  }, [seconds]);

  return idle;
}

export function Screensaver({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => new Date());
  const [drift, setDrift] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    const wander = window.setInterval(() => {
      // A new spot each minute, never the same one twice running.
      setDrift({ x: (Math.random() - 0.5) * DRIFT, y: (Math.random() - 0.5) * DRIFT });
    }, DRIFT_EVERY_MS);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(wander);
    };
  }, []);

  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="fixed inset-0 z-[90] overflow-hidden" style={{ background: 'rgb(var(--lam-field))' }}>
      {/* The desktop itself, barely lit: your own arrangement, recognisable but not readable. */}
      <div className="pointer-events-none absolute inset-0" style={{ opacity: 0.06 }} aria-hidden="true">
        {children}
      </div>
      <div
        className="absolute inset-0 flex flex-col items-center justify-center transition-transform duration-[3000ms] ease-in-out"
        style={{ transform: `translate(${drift.x * 100}%, ${drift.y * 100}%)` }}
      >
        <div className="lam-display text-[18vh] leading-none lam-ink" style={{ opacity: 0.82 }}>{time}</div>
        <div className="mt-4 text-[13px] lam-dim" style={{ letterSpacing: '0.22em' }}>
          {date.toUpperCase()}
        </div>
        {/* Under the clock, as a lock screen puts it: whose surface this is. */}
        <div className="mt-10">
          <Identity name={DEFAULT_IDENTITY} scale={1.1} spin />
        </div>
      </div>
      <p className="absolute bottom-6 left-0 right-0 text-center text-[10px] lam-dim" style={{ opacity: 0.4 }}>
        move to return
      </p>
    </div>
  );
}

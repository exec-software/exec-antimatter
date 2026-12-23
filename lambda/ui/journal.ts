/**
 * The live journal.
 *
 * Scope: universal. One instance for the surface, outside React, because things that need to
 * record something are not all components and none of them should have to be.
 *
 * Writing is deliberately trivial to do and hard to get wrong: a source, a level, a sentence,
 * and whatever structured fields the caller already has. A record nobody writes to is worse than
 * no record, because it looks like evidence of nothing happening.
 */
import { Journal, type Entry, type Filter, type Level, type Source } from '../core/journal';

const journal = new Journal(2000);
let revision = 0;
const listeners = new Set<() => void>();

/* Same pattern as the notice store, for the same hard-won reason: a getter that builds a fresh
   array every call re-renders forever under useSyncExternalStore. Subscribe to the number. */
export const journalRevision = (): number => revision;

export function subscribeJournal(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Coalesced to a frame, or to a microtask where there are no frames.
 *
 * A frame is the right unit on a screen: a burst of entries -- and bursts are the normal case --
 * becomes one re-render, timed to when the screen can show it. Off a screen there is no frame
 * and the next microtask is the same idea at the only granularity available.
 *
 * The fallback is not hypothetical tidiness. This module is reached by anything that writes to
 * the journal, which includes the harness, so assuming a browser here made every agent-facing
 * path untestable outside one -- and the harness had no tests at all, which is how it came to
 * hand out a stale document for weeks.
 */
let pending = false;
const soon = (run: () => void): void => {
  if (typeof requestAnimationFrame === 'function') { requestAnimationFrame(run); return; }
  queueMicrotask(run);
};
function publish(): void {
  revision += 1;
  if (pending) return;
  pending = true;
  soon(() => {
    pending = false;
    for (const listener of listeners) listener();
  });
}

export function note(
  source: Source,
  level: Level,
  message: string,
  fields?: Record<string, unknown>,
  subject?: string,
): Entry {
  const entry = journal.write({ at: Date.now(), source, level, message, fields, subject });
  publish();
  return entry;
}

export const entries = (filter: Filter = {}): readonly Entry[] => journal.read(filter);
export const tally = (filter: Filter = {}): Record<Level, number> => journal.tally(filter);
export const about = (subject: string): readonly Entry[] => journal.about(subject);
export const held = (): number => journal.held;

export function forgetJournal(): void {
  journal.forget();
  publish();
}

/**
 * Take over the console as well.
 *
 * A frontier interface mostly breaks in ways nobody wrote a handler for, and when it does the
 * evidence is a `console.error` in a devtools window an agent cannot see. Mirroring the console
 * into the journal is what makes that evidence reach both readers -- which is the same gap that
 * made Vite's failures invisible, arriving again by a different route.
 *
 * The original is always called, so the browser's own devtools lose nothing.
 */
export function mirrorConsole(): () => void {
  const levels: ReadonlyArray<['warn' | 'error', Level]> = [['warn', 'warn'], ['error', 'error']];
  const originals = levels.map(([method, level]) => {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      note('host', level, args.map(say).join(' '), { via: 'console' });
    };
    return [method, original] as const;
  });
  return () => { for (const [method, original] of originals) console[method] = original; };
}

function say(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try { return JSON.stringify(value); } catch { return String(value); }
}

import { note } from './journal';

/**
 * What happened to the code, as a record both a person and an agent can read.
 *
 * Scope: universal. The failure this exists to end: the transport breaks, the person sees an
 * error overlay, and the agent working on the same surface sees nothing at all and carries on as
 * though its change landed. Two parties, one system, different realities -- and the one with its
 * hands on the keyboard is the one that cannot tell. Every minute after that is spent building on
 * a version that was never running.
 *
 * So failures are recorded rather than displayed. An overlay is a report to whoever is looking at
 * the screen; this is a report to whoever asks, which includes a model that was not looking
 * because it has no eyes. Same event, same words, both readers -- the compression principle from
 * LAM-0003 applied to the one thing that had been exempt from it.
 *
 * It also drives the animation, deliberately. If the surface shows a swap it must have a record
 * of the swap, and if it has a record it should show it: one source, so the thing a person sees
 * and the thing an agent reads cannot disagree.
 */

export type ReloadOutcome =
  /** Code was replaced and the surface took it. */
  | 'swapped'
  /** The transport could not build it. Nothing was replaced; the running code is still running. */
  | 'build-failed'
  /** It was replaced and then threw while drawing. */
  | 'threw'
  /** The transport gave up on swapping and reloaded the page. Recorded because it is a loss. */
  | 'reloaded';

export interface ReloadEvent {
  at: number;
  outcome: ReloadOutcome;
  /** What was replaced: a module path, an atom id, or whatever the transport named. */
  subject: string;
  /** Why, when something went wrong. The compiler's words, not a paraphrase. */
  because?: string;
  /** The offending source, when the transport provides it. */
  frame?: string;
}

const events: ReloadEvent[] = [];
const listeners = new Set<() => void>();
const LIMIT = 200;

export function recordReload(event: Omit<ReloadEvent, 'at'> & { at?: number }): void {
  events.push({ at: event.at ?? Date.now(), ...event });
  if (events.length > LIMIT) events.splice(0, events.length - LIMIT);
  for (const listener of listeners) listener();
  /*
    Also to the journal, which keeps its own record for a different question. This ledger answers
    "is the code healthy"; the journal answers "what happened just before it broke", and that
    answer is only useful if a failed swap appears in the same ordered stream as the operation
    that ran next and the notice it raised.
  */
  note(
    'reload',
    event.outcome === 'swapped' ? 'info' : event.outcome === 'reloaded' ? 'warn' : 'error',
    event.outcome === 'swapped' ? `swapped ${event.subject}` : `${event.outcome}: ${event.subject}`,
    { outcome: event.outcome, because: event.because, frame: event.frame },
    event.subject,
  );
}

export const reloads = (): readonly ReloadEvent[] => events;

export const subscribeReloads = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/**
 * Is the code that is running the code that was written?
 *
 * The question an agent has to be able to ask before it believes its own last edit. `healthy`
 * is false whenever the most recent attempt to replace something failed, which is exactly when
 * an agent would otherwise carry on against a version that never loaded.
 */
export function reloadHealth(): {
  healthy: boolean;
  because?: string;
  lastFailure?: ReloadEvent;
  swaps: number;
  failures: number;
} {
  const failures = events.filter((one) => one.outcome !== 'swapped');
  const last = events[events.length - 1];
  const lastFailure = failures[failures.length - 1];
  const healthy = !last || last.outcome === 'swapped';
  return {
    healthy,
    because: healthy
      ? undefined
      : `The last change was not applied: ${last.because ?? last.outcome}.`,
    lastFailure,
    swaps: events.length - failures.length,
    failures: failures.length,
  };
}

interface Transport {
  on(event: string, callback: (payload: unknown) => void): void;
}

/**
 * Listen to whatever transport is delivering code, and write down what it says.
 *
 * Vite's events are the ones available in this build. They are not a long-term dependency -- the
 * transport is meant to be replaceable (LAM-0006) -- which is why everything it reports is
 * flattened into this vocabulary immediately rather than passed around in its own shape.
 *
 * `vite:error` is the important one and the reason this file exists: it is what the person sees
 * as a full-screen overlay, and until now it was the one thing happening to the surface that
 * never reached anybody who was not looking at it.
 */
export function watchTransport(hot: Transport | undefined): void {
  if (!hot) return;

  hot.on('vite:error', (payload) => {
    const error = (payload as { err?: { message?: string; frame?: string; id?: string } })?.err;
    recordReload({
      outcome: 'build-failed',
      subject: error?.id ?? 'unknown module',
      because: error?.message ?? 'The transport reported an error with no message.',
      frame: error?.frame,
    });
  });

  hot.on('vite:afterUpdate', (payload) => {
    const updates = (payload as { updates?: { path?: string }[] })?.updates ?? [];
    for (const update of updates) {
      recordReload({ outcome: 'swapped', subject: update.path ?? 'a module' });
    }
    if (updates.length === 0) recordReload({ outcome: 'swapped', subject: 'a module' });
  });

  // A full reload is a failure of hot swapping even when it looks like success: whatever the
  // surface was holding is gone. Recorded so that "it came back" is never mistaken for "it
  // never went away".
  hot.on('vite:beforeFullReload', (payload) => {
    recordReload({
      outcome: 'reloaded',
      subject: (payload as { path?: string })?.path ?? 'the page',
      because: 'The transport could not swap this in place and reloaded the page.',
    });
  });
}

/**
 * Catch what the transport cannot see: code that loaded and then failed while drawing.
 *
 * A build error is the transport's to report. A component that throws on its first render after
 * a swap is not -- as far as the transport is concerned that update succeeded, and without this
 * the ledger would call it 'swapped' and an agent would believe it.
 */
export function watchRuntimeFailures(): () => void {
  const onError = (event: ErrorEvent) => {
    recordReload({
      outcome: 'threw',
      subject: event.filename || 'the surface',
      because: event.message,
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    recordReload({
      outcome: 'threw',
      subject: 'a promise',
      because: reason instanceof Error ? reason.message : String(reason),
    });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

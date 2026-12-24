/**
 * The stage set aside, and the way back to it.
 *
 * Scope: universal. Not in the lattice, deliberately.
 *
 * ## What this is for
 *
 * Full screen is a view of the page rather than a change to it (see `Lattice.stage`), and the
 * stage was built so that leaving it needs nothing remembered: a card keeps its place and its
 * size, so putting it back is free. That is true, and it is why `unstage-molecule` can be a
 * single clean operation.
 *
 * What it does not give you is a way *back*. Leaving full screen is a one-way door: the stage
 * becomes null and what had been on it is gone from the surface's knowledge. That is fine for
 * "leave full screen", which is what somebody asks for when they are finished with it. It is not
 * fine for the two things this module exists to serve, which are both round trips:
 *
 *   - **The home key.** Press it with something full screen and the desktop comes back, loose
 *     cards and all. Press it again and you are returned to what you were doing. A person using
 *     this is glancing, not finishing, and a glance that costs you your place is not a glance.
 *   - **A notice that needs the desktop.** An agent watching a long job has its reports on the
 *     desktop; something flags; the surface pulls back so the person can see it, and then goes
 *     back on its own. See the `recall` escalation in `core/attention`.
 *
 * Both are the same act -- set the stage aside, put it back -- so they are one mechanism with
 * two callers rather than two implementations that drift. That is LAM-0003.
 *
 * ## Why it is not in the document
 *
 * Because it is not part of the arrangement. The same reasoning as `ui/attention`: the lattice is
 * a document somebody saved and may share, and "what I had full screen before I glanced at my
 * desktop" is a fact about the last four seconds. In the document it would be saved with the
 * view, come back when the view is reopened, and give the undo stack an opinion about a glance.
 *
 * It is also why nothing here validates that the held cards still exist. They may not -- a card
 * can be closed while the desktop is showing -- so the shell filters on the way back and puts
 * back what is still there. Holding a stale id is not an error; insisting on it would be.
 */
import type { Stage } from '../core/lattice';

/** Who set the stage aside, which decides how it comes back. */
export type Caller =
  /** The person, with the home key. It stays aside until they ask for it back. */
  | 'person'
  /** A notice that asked for the desktop. It comes back on its own. */
  | 'notice';

export interface SetAside {
  stage: Stage;
  by: Caller;
  /**
   * The notice that caused it, when one did.
   *
   * Held so that seeing the notice can be what ends the interruption: the person clicks the
   * toast, the notice clears, and the surface goes back. Without this the only way back from an
   * agent's interruption would be a timer, and a timer is the fallback rather than the design --
   * somebody who has already looked should not have to wait out a countdown.
   */
  key?: string;
  at: number;
}

let aside: SetAside | null = null;
let revision = 0;
const listeners = new Set<() => void>();

function publish(): void {
  revision += 1;
  for (const listener of listeners) listener();
}

/**
 * A number that changes when the held stage does.
 *
 * A number rather than the value itself, for the reason written out at length in
 * `ui/attention`: `useSyncExternalStore` compares snapshots by identity, and a getter that
 * builds anything fresh re-renders until React gives up and unmounts the page.
 */
export const homecomingRevision = (): number => revision;

export function subscribeHomecoming(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What is being held, if anything. */
export const setAside = (): SetAside | null => aside;

/**
 * Hold a stage.
 *
 * A second call while something is already held keeps the first. The case is real: an agent
 * raises a notice that pulls back to the desktop, and while the person is reading it another
 * one arrives. The first hold is the one that knows what the person was actually doing, and
 * overwriting it with `null`-made-from-nothing would strand them on the desktop.
 */
export function hold(stage: Stage, by: Caller, key?: string): void {
  if (aside) return;
  aside = { stage: { molecules: [...stage.molecules], mode: stage.mode }, by, at: Date.now() };
  if (key !== undefined) aside.key = key;
  publish();
}

/** Take back what was held, clearing it. Null if nothing was. */
export function reclaim(): SetAside | null {
  const held = aside;
  if (held) { aside = null; publish(); }
  return held;
}

/**
 * Drop what was held without going back to it.
 *
 * For when the person makes the question moot themselves -- they stage something else while the
 * desktop is showing, so there is no longer a "back" worth returning to. Silent, because from
 * where they are sitting nothing happened.
 */
export function release(): void {
  if (!aside) return;
  aside = null;
  publish();
}

/** For tests and for a surface being torn down. */
export function forgetHomecoming(): void {
  aside = null;
  publish();
}

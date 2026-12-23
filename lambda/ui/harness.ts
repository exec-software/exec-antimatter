/**
 * The surface, reachable by something that is not a pointer.
 *
 * Scope: universal. Anomalous treats an operating system as a harness for agents, so an agent
 * has to be able to do anything a person at the keyboard can do, and see more than they can --
 * state as data rather than inferred from pixels. This is where that becomes true of Lambda
 * rather than aspirational.
 *
 * It is installed on `window` because that is the seam a debugger, a test, or an agent driving
 * the application already has. It is not a back door: every action goes through the same
 * `applyOperation` the pointer uses and the same policy (`lambda/core/policy.ts`), and the actor
 * is required rather than assumed. The point of a harness is that the controls are the real
 * ones -- a second, lesser path would fall behind the first within a month and leave the agent a
 * tourist in a system it is meant to be running.
 *
 * ## Why permission lives here and not in the model
 *
 * The reflex is to make the agent refuse: train it not to read memory, not to look at registers,
 * not to do anything that resembles reverse engineering. That is the wrong layer, and it fails
 * in both directions at once. It blocks the legitimate case -- somebody says "I don't know why
 * this is going off the rails" about their own game, on their own machine, and the useful next
 * step is exactly to read the thing naively, the way a person reverse engineering it would. And
 * it does not stop the illegitimate case, because a refusal trained into a model is a refusal
 * that can be talked out of.
 *
 * Enforce it where it can actually be enforced: at the software control level, with the context
 * physically present. The system knows whose process this is, who is asking, and whether anybody
 * is watching. Those are facts, not judgements, and a policy made of facts does not need to be
 * persuaded. Which is what lets the model be *useful* on exactly the requests a guardrail would
 * have refused -- the ability and the restraint come from different places, so neither has to be
 * crippled to get the other.
 *
 * `window.lambda` is this idea at the smallest scale that exists today: full reach, every call
 * answered by the policy, everything recorded.
 */
import { type Control, type ControlResult, CONSEQUENCE, inspect } from '../core/control';
import { applyOperation } from '../core/operations';
import { type Actor, type Policy, createPolicy } from '../core/policy';
import type { Lattice } from '../core/lattice';
import type { Operation } from '../core/operations';
import { atomGeneration, canRevertAtom, catalogue, revertAtom } from './registry';
import { reloadHealth, reloads } from './reloads';
import { clearNotice, currentNotices, raiseNotice } from './attention';
import type { Notice } from '../core/attention';

/**
 * Who is driving, when the caller does not say.
 *
 * Unattended, deliberately. An agent calling in from outside the window usually *is* alone --
 * that is the normal case for a script, a test, or an agent working while somebody is away --
 * and a default that assumes somebody is watching would quietly grant the two consequences the
 * policy exists to hold back. A caller who is in fact being watched can say so, and should.
 */
const UNNAMED = 'unnamed';

/** How a caller names itself: a kind, and for an agent an id and whether anybody is watching. */
export interface ActorRequest {
  kind?: Actor['kind'];
  id?: string;
  attended?: boolean;
}

export interface Harness extends Control {
  /** Bind an actor once, rather than passing it to every call. */
  as(actor: ActorRequest): BoundHarness;
  /** Every atom the surface can place, with how many times each has been bound. */
  atoms(): { id: string; title: string; category: string; generation: number }[];
  policy: Policy;
  /** The arrangement as a document, for reading, diffing or saving outside the application. */
  document(): Lattice;
  /**
   * Is the running code the code that was written?
   *
   * The question to ask before believing the last edit landed. An agent that skips it builds on
   * a version that may never have loaded -- which was the old failure exactly: the person saw an
   * error overlay and the agent saw nothing at all.
   */
  health(): ReturnType<typeof reloadHealth>;
  /** Every swap and every failure, in order. */
  reloads(): ReturnType<typeof reloads>;
  /** Put an atom back to the implementation that was running before the last swap. */
  revert(atom: string): ReturnType<typeof revertAtom>;
  canRevert(atom: string): boolean;
  /**
   * Say that something needs looking at.
   *
   * The system knows things the person does not -- a scan found something, a job failed, a
   * process is behaving oddly -- and this is how it says so as part of the interface rather than
   * beside it. Given a `subject` the card itself changes; without one it goes to the corner.
   */
  notice(notice: Omit<Notice, 'at'> & { at?: number }): void;
  clearNotice(key: string): void;
  notices(): readonly Notice[];
}

export interface BoundHarness {
  inspect: Control['inspect'];
  apply(operation: Operation): ReturnType<Control['apply']>;
  ledger: Control['ledger'];
}

/**
 * Build a harness over a live store.
 *
 * `dispatch` is the store's own, rather than a private apply-and-write, so an agent's change
 * lands on the undo stack exactly like a person's. That matters more than it looks: the first
 * thing anybody does after an agent rearranges their surface badly is press undo, and an agent
 * whose work is not undoable is an agent nobody will let near a surface twice.
 */
export function createHarness(
  read: () => Lattice,
  dispatch: (operation: Operation) => string | null,
  policy: Policy = createPolicy(),
): Harness {
  /*
    The surface as of the last change this harness made, which is not always what `read` says.

    `read` reaches React state, and React state settles on its own schedule -- so an agent that
    applied an operation and immediately inspected saw the arrangement as it was *before* its own
    change. Unusable: reading back what you just did is most of what inspection is for, and a
    tool that lies about it will have an agent building on a surface that does not exist.

    So the result of each change is kept here and handed out until the store catches up. The
    operation is applied twice -- once here, once by the store -- which is free and exact, because
    `applyOperation` is pure and both start from the same document.
  */
  let settled: Lattice | null = null;
  const current = (): Lattice => {
    const stored = read();
    if (settled && stored.revision >= settled.revision) settled = null;
    return settled ?? stored;
  };

  const driver: Control = {
    inspect: () => inspect(current()),
    apply(operation, actor): ControlResult {
      const verdict = policy.decide({
        operation: `lattice.${operation.kind}`,
        consequence: CONSEQUENCE[operation.kind] ?? 'arrangement',
        actor,
        detail: { operation: operation.kind },
      });
      if (!verdict.allowed) return { ok: false, verdict, reason: 'refused' };
      const predicted = applyOperation(current(), operation);
      const refusal = dispatch(operation);
      if (refusal) return { ok: false, reason: 'invalid', because: refusal };
      if (predicted.ok) settled = predicted.lattice;
      return { ok: true, verdict, lattice: current() };
    },
    ledger: () => policy.ledger(),
  };
  return {
    ...driver,
    policy,
    document: current,
    health: reloadHealth,
    reloads,
    revert: revertAtom,
    canRevert: canRevertAtom,
    notice: raiseNotice,
    clearNotice,
    notices: currentNotices,
    atoms: () => catalogue().map((spec) => ({
      id: spec.id,
      title: spec.title,
      category: spec.category,
      generation: atomGeneration(spec.id),
    })),
    as(actor) {
      const bound: Actor = actor.kind === 'person'
        ? { kind: 'person' }
        : actor.kind === 'host'
          ? { kind: 'host' }
          : {
            kind: 'agent',
            id: actor.id ?? UNNAMED,
            attended: actor.attended ?? false,
          };
      return {
        inspect: driver.inspect,
        apply: (operation: Operation) => driver.apply(operation, bound),
        ledger: driver.ledger,
      };
    },
  };
}

declare global {
  interface Window { lambda?: Harness }
}

/**
 * Put the harness where something outside the application can reach it.
 *
 * Returns the removal, so a shell that unmounts does not leave a handle pointing at a surface
 * that is no longer there -- an agent acting through a stale harness would be writing to a store
 * nothing renders, which is the kind of fault that wastes an afternoon.
 */
export function installHarness(harness: Harness): () => void {
  window.lambda = harness;
  return () => { if (window.lambda === harness) delete window.lambda; };
}

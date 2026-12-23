/**
 * Replacing code while it runs.
 *
 * Scope: desktop. Specification only. See LAM-0006 for why this is a system feature rather than
 * a development convenience: an agent runs below the applications and writes interface on
 * demand, so replacing running code is the normal mode of operation and there is no "after
 * development" in which it could be switched off.
 */
import type { ModuleId } from './module';
import type { Actor, Label, Verdict } from './permission';

/**
 * Where an implementation came from.
 *
 * The registry does not care, which is the point -- the seam is the same for a module the system
 * shipped, one a person installed and one a model wrote ninety seconds ago. The *permission*
 * system cares enormously, which is why the origin travels with the swap instead of being
 * inferred later from something that looks like a file path.
 */
export type Origin =
  | { kind: 'package'; package: string; version: string }
  /** Written at runtime. `by` is the agent, `prompt` is what it was asked for. */
  | { kind: 'generated'; by: string; prompt?: string }
  /** Supplied by a person, from a file or an editor. */
  | { kind: 'authored'; path?: string }
  /** The development transport, where there is one. Never present in a shipped system. */
  | { kind: 'development' };

export interface Swap {
  /** What is being replaced. The id is the whole of the binding; nothing holds the old code. */
  module: ModuleId;
  origin: Origin;
  /**
   * The implementation, in whatever form the host accepts -- source to compile, a compiled
   * artefact, a handle to something already loaded. Deliberately opaque: a kit that fixed this
   * would be a kit about one language, and Anomalous past the kernel is Matrix and Ny.
   */
  implementation: unknown;
  /** What the code may do, carried with it so the fifth link can be asked before it runs. */
  label?: Label;
}

/**
 * What a swap did.
 *
 * Total, like every other answer in this kit: it reports, it does not throw. A swap that failed
 * is an ordinary outcome -- especially for generated code, where the normal case is that a
 * version throws and the next one does not -- and a caller forced to handle an exception as well
 * as a refusal will get one of the two paths wrong.
 */
export type SwapResult =
  | { ok: true; module: ModuleId; generation: number }
  /** Refused before running: policy, a missing capability, an actor acting unattended. */
  | { ok: false; reason: 'refused'; verdict: Verdict }
  /** Would not load: it did not compile, or it did not export what it said it would. */
  | { ok: false; reason: 'invalid'; because: string }
  /**
   * Loaded and then threw while drawing.
   *
   * Distinguished from `invalid` because the remedies differ and an agent has to tell them
   * apart: invalid means write it again, threw means the code is plausible and the fault is in
   * what it did. The previous implementation keeps running either way.
   */
  | { ok: false; reason: 'threw'; because: string };

export interface Reloader {
  /**
   * Replace a module's implementation. The arrangement is untouched: place, size, props,
   * neighbours, and everything those hold.
   *
   * Goes through the policy's `act` link with the actor every time, including -- especially --
   * when an agent does it unattended.
   */
  swap(swap: Swap, actor: Actor): Promise<SwapResult>;

  /**
   * Put back the implementation that was running before the last swap of this module.
   *
   * Required rather than optional. When code is generated continuously, the ability to say "that
   * was worse" is not a luxury, and asking the model that just broke it to reconstruct what it
   * replaced is not a recovery plan.
   */
  revert(module: ModuleId, actor: Actor): Promise<SwapResult>;

  /**
   * Every swap, including the ones that worked.
   *
   * The same argument as the permission ledger: a history of failures only tells you about the
   * changes that did not happen. After something goes wrong the question is what succeeded, and
   * on a surface that rewrites itself the answer is not reconstructible from anything else.
   */
  history(module?: ModuleId): readonly { swap: Swap; result: SwapResult; at: number }[];
}

/**
 * What a host must guarantee for any of this to be worth having.
 *
 * Written as prose because they are obligations rather than types, and because every one of them
 * was learned by watching it fail.
 */
export interface ReloadContract {
  /** The arrangement is not the code: no swap may move, resize, close or re-order anything. */
  readonly arrangementSurvives: true;
  /** A module that fails to load leaves the running one in place, and says why. */
  readonly failureKeepsTheRunningCode: true;
  /** New code always gets a fresh attempt, even where the previous version threw on every draw. */
  readonly failureIsNotSticky: true;
  /** A swap reaches what is on screen immediately, rather than at the next unrelated repaint. */
  readonly swapsAreObservable: true;
  /** Nothing holds a direct reference to an implementation; every path goes through the id. */
  readonly bindingIsByIdAlone: true;
}

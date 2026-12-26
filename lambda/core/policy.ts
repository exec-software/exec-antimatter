/**
 * What is allowed to happen on this surface, and the record of what did.
 *
 * Scope: universal. This is `lambda/sdk/permission.ts` made real -- not the whole five-link
 * chain, which needs packages and ports that do not exist yet, but the link that does exist
 * today and is already being used: `act`. Who is asking, what they want to do, and whether
 * somebody is watching.
 *
 * It is here rather than in the agent layer on purpose. **The policy is not a thing agents pass
 * through on their way to the real API; it is the real API.** A permission system that sits
 * beside the control surface is a permission system with a way around it, and the way around it
 * is always the path somebody takes when they are in a hurry.
 *
 * One model for both actors. A person clicking and an agent calling are the same operation,
 * asked the same question. Not a user permission system with an agent exception bolted on: two
 * systems drift, and the gap between them is where the incident happens.
 *
 * Pure: no React, no DOM, no Node. Antimatter Next has to be able to read this.
 */

/** Who is asking. The same request from different parties can get different answers. */
export type Actor =
  | { kind: 'person' }
  /**
   * An agent acting for somebody.
   *
   * `attended` carries almost all of the policy. A person who can see what is happening can stop
   * it; an unattended agent at three in the morning cannot be stopped by anyone. That is the
   * difference that matters, rather than which model it is or how much it is trusted.
   */
  | { kind: 'agent'; id: string; attended: boolean }
  /** The surface itself: restoring an arrangement, migrating, cleaning up after a swap. */
  | { kind: 'host' };

/**
 * What an operation costs if it is wrong.
 *
 * Not a trust level and not a severity -- a question about reversibility and reach, which is
 * what actually decides whether something should happen without a person present.
 */
export type Consequence =
  /** Changes the arrangement. Undoable, local, and visible the instant it happens. */
  | 'arrangement'
  /** Changes a preference. Persists, but affects only this surface and is easily put back. */
  | 'preference'
  /** Runs code, or starts something that runs code. Bounded here; not bounded in principle. */
  | 'execute'
  /** Leaves the machine, or is seen by somebody else. Cannot be taken back once done. */
  | 'outward'
  /** Destroys something a person would have to recreate by hand. */
  | 'destructive'
  /**
   * Takes the person's attention away from what they chose to be doing.
   *
   * The sixth, added when the surface gained a way for a program to pull the view back to the
   * desktop (see `Escalation` in `core/attention`). None of the first five fitted, and bending
   * one of them to fit would have been the whole mistake: an interruption is undoable, local and
   * instantly visible, which is `arrangement` word for word, and it runs no code, so by the
   * letter of the taxonomy an unattended agent could seize the screen as freely as it can move a
   * card.
   *
   * The thing the first five measure is what a change costs to put back. This one measures
   * something else -- it costs nothing to put back and takes something that cannot be returned,
   * which is the person's place in their own work. An agent that may interrupt whenever it
   * judges the matter important is an agent people learn to distrust, and then an agent whose
   * genuinely urgent interruption is ignored along with the rest.
   *
   * So it is the first consequence that is not about damage. It is about who decides where
   * somebody is looking, which on a system where agents are co-partners is a question that comes
   * up constantly and deserves its own word rather than a corner of somebody else's.
   */
  | 'interrupt';

export interface Request {
  /** What is being attempted, as the shared command vocabulary names it. */
  operation: string;
  consequence: Consequence;
  actor: Actor;
  /** Anything worth recording beside the decision. Never required to make one. */
  detail?: Record<string, unknown>;
}

export interface Verdict {
  allowed: boolean;
  /**
   * Why, in a sentence somebody can read.
   *
   * Required for a grant as much as for a refusal. A permission system nobody can read is a
   * permission system nobody supervises, and supervision is the whole reason to have one.
   */
  because: string;
  /** What would make this allowed. Present whenever there is an answer to that question. */
  remedy?: string;
}

/**
 * What an unattended agent may do without being asked.
 *
 * Arrangement and preference changes: yes. They are visible, reversible, and refusing them would
 * make an agent useless at the one job it is most obviously for -- putting the surface in the
 * state the work needs.
 *
 * Execution and anything outward: no, not unattended. Not because an agent is untrusted, but
 * because these are the two that cannot be undone by noticing afterwards. Running code has
 * effects the surface never sees, and anything outward has been seen by somebody else by the
 * time it is regretted.
 */
const UNATTENDED: Record<Consequence, boolean> = {
  arrangement: true,
  preference: true,
  execute: false,
  outward: false,
  destructive: false,
  /*
    Not unattended, and the reason differs from the two above it.

    Execution and outward effects are refused because noticing afterwards does not undo them. An
    interruption is refused for the opposite reason: noticing is the entire effect. An unattended
    agent judging its own news urgent enough to move somebody's screen is the one actor with no
    way to know whether this is the fourth time in a minute, and the cost of being wrong lands on
    every later interruption rather than on this one.

    `grant` is the pressure valve and the reason this is a refusal rather than a prohibition. An
    agent watching something that genuinely cannot wait -- a build that must not be left broken, a
    scan that found something live -- is exactly what a person would grant this to, for a while,
    on purpose. That is a decision they make knowing what it means, which is the difference
    between a permission and an assumption.
  */
  interrupt: false,
};

export interface Entry {
  request: Request;
  verdict: Verdict;
  at: number;
}

export interface Policy {
  check(request: Request): Verdict;
  /** Ask and record in one step, which is how every caller should use it. */
  decide(request: Request): Verdict;
  /**
   * Everything that was asked, including what was allowed.
   *
   * A ledger of refusals only describes the things that did not happen. After something goes
   * wrong the useful question is what succeeded, and that has to have been written down before
   * anyone knew to look for it.
   */
  ledger(): readonly Entry[];
  /** For a person who wants to let an unattended agent do more, for a while or for good. */
  grant(operation: string, by: Actor): void;
  revoke(operation: string): void;
  granted(): readonly string[];
}

export function createPolicy(now: () => number = () => Date.now(), limit = 500): Policy {
  const entries: Entry[] = [];
  const grants = new Set<string>();

  const check = (request: Request): Verdict => {
    const { actor, consequence, operation } = request;
    if (actor.kind === 'person') {
      return { allowed: true, because: 'A person asked for it, at the keyboard.' };
    }
    if (actor.kind === 'host') {
      return { allowed: true, because: 'The surface asked for it as part of its own work.' };
    }
    if (actor.attended) {
      return {
        allowed: true,
        because: 'An agent asked for it while somebody is watching, and can be stopped.',
      };
    }
    if (grants.has(operation)) {
      return { allowed: true, because: `Unattended agents have been granted ${operation}.` };
    }
    if (UNATTENDED[consequence]) {
      return { allowed: true, because: `Unattended, but ${consequence} changes are visible and reversible.` };
    }
    return {
      allowed: false,
      // "an execute action", not "a execute action": these sentences are read by people.
      because: `${operation} is ${consequence === 'execute' || consequence === 'outward' || consequence === 'arrangement' ? 'an' : 'a'} ${consequence} action and no one is watching.`,
      remedy: `Run it while somebody is present, or grant ${operation} to unattended agents.`,
    };
  };

  return {
    check,
    decide(request) {
      const verdict = check(request);
      entries.push({ request, verdict, at: now() });
      // Bounded: a surface that an agent drives can ask thousands of questions an hour, and a
      // ledger that grows without limit becomes the fault it was meant to help diagnose.
      if (entries.length > limit) entries.splice(0, entries.length - limit);
      return verdict;
    },
    ledger: () => entries,
    grant(operation, by) {
      grants.add(operation);
      entries.push({
        request: { operation: 'policy.grant', consequence: 'preference', actor: by, detail: { operation } },
        verdict: { allowed: true, because: `${operation} granted to unattended agents.` },
        at: now(),
      });
    },
    revoke(operation) { grants.delete(operation); },
    granted: () => [...grants],
  };
}

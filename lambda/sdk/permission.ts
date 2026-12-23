/**
 * What is allowed to happen, and where that is decided.
 *
 * Scope: desktop. Specification only.
 *
 * The most important file here. The moment one vendor's module can hand data to another vendor's
 * module, and an agent can arrange that on somebody's behalf, "is this allowed" stops being a
 * question with one answer in one place. It is five questions at five links, and a system that
 * answers it once at the edge is a system that cheerfully moves anything anywhere on the say-so
 * of a model.
 *
 * One model covers both actors. An agent connecting two modules and a person dragging a wire
 * between them are the same operation and go through the same check. Not a user permission system
 * with an AI exception bolted beside it: two systems drift, and the gap between them is where the
 * incident happens.
 */
import type { ModuleId, PortType } from './module';

/** Who is asking. The same question, asked by different parties, may get different answers. */
export type Actor =
  | { kind: 'person' }
  /**
   * An agent acting for somebody. `attended` is the difference that matters: a person watching
   * this happen can stop it, and an unattended agent at three in the morning cannot be stopped by
   * anybody. Most of the interesting policy lives on this one boolean.
   */
  | { kind: 'agent'; id: string; attended: boolean }
  /** The system itself: restoring an arrangement, migrating, cleaning up. */
  | { kind: 'host' };

/**
 * What the data is, travelling with the data.
 *
 * Tagged rather than filed (LAM-0001): a classification is a property of the thing, not of the
 * folder it was sitting in, so it survives being moved, converted and passed on. The failure mode
 * of directory-based permission is that a copy launders it.
 */
export interface Label {
  /** Free-form, host-interpreted: 'personal', 'credential', 'install', 'work', whatever. */
  tags: readonly string[];
  /** Where it came from, so a chain can be reconstructed after the fact. */
  origin?: ModuleId;
}

/** The five links. Each is a different question and each is enforced separately. */
export type Decision =
  /** 1. May this module offer this at all? Asked when the package is installed and on change. */
  | { link: 'expose'; module: ModuleId; capability: string }
  /** 2. May this leave the module? An export port is a hole in an application's side. */
  | { link: 'emit'; module: ModuleId; port: string; label: Label }
  /**
   * 3. May this flow from here to there? The interesting one: neither vendor knows about the
   * other, so neither can have agreed. The person did, and the host makes that specific.
   */
  | { link: 'connect'; from: ModuleId; to: ModuleId; type: PortType; label: Label }
  /** 4. Does the data itself permit this, wherever it has got to? */
  | { link: 'use'; label: Label; purpose: string }
  /** 5. May this actor do it unattended? Asked last, and separately, on purpose. */
  | { link: 'act'; actor: Actor; operation: string };

export interface Verdict {
  allowed: boolean;
  /**
   * Why, in a sentence a person can read.
   *
   * Required for a refusal and for a grant alike. A permission system nobody can read is a
   * permission system nobody supervises, and supervision is the entire point of there being one
   * -- see the note on transparency in LAM-0002.
   */
  because: string;
  /** What would make this allowed: a grant to request, a conversion to apply, a person to ask. */
  remedy?: string;
  /** True if a person could grant this now. False means it is refused by policy, not by absence. */
  grantable?: boolean;
}

/**
 * The policy a host implements.
 *
 * Deliberately synchronous and total: it answers, it does not throw, and it does not ask the
 * caller to handle an error path as well as a refusal path. A refusal is an ordinary answer.
 */
export interface Policy {
  check(decision: Decision): Verdict;
  /**
   * Everything that happened, including what was allowed.
   *
   * An audit trail of refusals only tells you about the attacks that failed. The useful question
   * after an incident is what succeeded, and that has to have been recorded before anybody knew
   * to look.
   */
  record(decision: Decision, verdict: Verdict): void;
}

/**
 * A grant a person made, which is revocable and visible.
 *
 * Grants are per-connection rather than per-application for the reason the whole system exists:
 * "Photoshop may talk to Unreal" is not a thing anybody meant. "This export may reach this
 * import" is.
 */
export interface Grant {
  id: string;
  decision: Decision;
  /** Who granted it, when, and whether a person was present at the time. */
  by: Actor;
  at: number;
  /** Absent means until revoked. A grant that cannot expire is a grant nobody revisits. */
  until?: number;
}

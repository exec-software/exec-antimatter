/**
 * The surface, driven by something that is not a pointer.
 *
 * Scope: universal, and foundational to the ABI rather than a convenience. Anomalous treats an
 * operating system as a harness for agents, so the question is not whether an agent can be given
 * a way in -- it is whether the way in is **the same one** a person uses, or a second, lesser
 * one bolted alongside.
 *
 * It has to be the same one, for a reason that outlives any particular agent: a parallel path is
 * a path that falls behind. Every feature added to the pointer and forgotten on the other side
 * becomes something an agent cannot do, and the list grows quietly until the agent is a tourist
 * in a system it is supposed to be running. So this does not wrap a subset of the surface. It
 * reaches the same operations, through the same validation, with the same refusals, and adds
 * only what a person gets for free and a program does not: the ability to *see* the state rather
 * than infer it from pixels.
 *
 * The principle that makes this cheap is the one in LAM-0003: a control designed for a person
 * *or* a program should be compressed into one thing both can use. `applyOperation` was already
 * that. This is the other end of it.
 *
 * Every action carries an actor and goes through the policy (`policy.ts`), including when the
 * actor is a person -- so the ledger is a complete account of what happened to this surface,
 * rather than an account of what the agents did while the person's changes went unrecorded.
 */
import { atomsOf, type Lattice, moleculesOf, walkCells } from './lattice';
import { type Operation, applyOperation } from './operations';
import type { Actor, Consequence, Entry, Policy, Verdict } from './policy';

/**
 * What each operation costs if it is wrong.
 *
 * Every operation is named here, and the exhaustive type means a new one cannot be added without
 * this answer being given. That is deliberate: "what does this cost" is a question somebody
 * should have to answer while they still remember what they built, not one inferred later by a
 * reviewer reading a diff.
 */
export const CONSEQUENCE: Record<Operation['kind'], Consequence> = {
  rename: 'arrangement',
  'place-molecule': 'arrangement',
  // Undoable like the rest: a card removed is a card the undo stack still holds.
  'remove-molecule': 'arrangement',
  'move-molecule': 'arrangement',
  'move-placement': 'arrangement',
  'split-cell': 'arrangement',
  'collapse-cell': 'arrangement',
  'stage-molecule': 'arrangement',
  'unstage-molecule': 'arrangement',
  'set-stage-mode': 'arrangement',
  /*
    An arrangement like its siblings, which is what lets a notice ask for it unattended.

    Worth being explicit about, because this is the one stage operation a program reaches by
    itself: `recall` sets the stage aside and this puts it back. Putting somebody back where they
    were is the gentler half of that round trip -- it is the *interruption* that deserves
    scepticism, and the interruption is the notice, which is governed where notices are. A
    restore classified any heavier than this would strand a person on their desktop after an
    unattended agent pulled them there, which is a worse outcome than the pull.
  */
  'restore-stage': 'arrangement',
  'bring-to-front': 'arrangement',
  'raise-card': 'arrangement',
  'merge-molecules': 'arrangement',
  'detach-atom': 'arrangement',
  'break-molecule': 'arrangement',
  'gather-molecules': 'arrangement',
  'resize-split': 'arrangement',
  'set-arrangement': 'arrangement',
  'convert-cell': 'arrangement',
  'add-atom': 'arrangement',
  'remove-atom': 'arrangement',
  // Props can hold a program -- a Matrix source, a page to load -- so this is the one operation
  // on the arrangement that can reach past the arrangement.
  'set-atom-props': 'execute',
  /*
    Connecting is more than rearranging. It makes data flow between two pieces that never agreed
    about each other -- usually written by different people, who could not have agreed -- and the
    person wiring them is the one supplying the consent. That is a decision somebody should be
    present for, and it is why `connect` is its own link in the permission chain rather than a
    special case of acting (`lambda/sdk/permission.ts`).
  */
  connect: 'execute',
  /* Cutting a connection only ever stops something happening. */
  disconnect: 'arrangement',
  /*
    A rule, a roll-up and clearing the surface all only move things about -- which is what
    `arrangement` means, and why an unattended agent may do them. Worth noticing that
    `clear-surface` touches every card at once and is still only an arrangement: the test is what
    a change can reach past the page, not how much of the page it touches.
  */
  'set-rule': 'arrangement',
  roll: 'arrangement',
  'clear-surface': 'arrangement',
};

/** What the surface looks like, as data rather than as pixels. */
export interface Inspection {
  lattice: Lattice;
  /** Every atom instance on the page, with where it is. */
  atoms: { instance: string; atom: string; molecule: string; props: Record<string, unknown> }[];
  cells: { id: string; kind: string }[];
  molecules: { id: string; title?: string; atoms: number }[];
  stage: { molecules: readonly string[]; mode: string } | null;
  revision: number;
}

export type ControlResult =
  | { ok: true; verdict: Verdict; lattice: Lattice }
  | { ok: false; verdict: Verdict; reason: 'refused' }
  | { ok: false; reason: 'invalid'; because: string };

export interface Control {
  inspect(): Inspection;
  /** `actor` may be omitted; omitting it means the weakest actor, never the strongest. */
  apply(operation: Operation, actor?: Actor): ControlResult;
  ledger(): readonly Entry[];
}

export function inspect(lattice: Lattice): Inspection {
  const molecules: Inspection['molecules'] = [];
  const cells: Inspection['cells'] = [];
  const atoms: Inspection['atoms'] = [];
  for (const cell of walkCells(lattice.root)) {
    cells.push({ id: cell.id, kind: cell.kind });
  }
  // Walked rather than taken from `allAtoms`, because an atom on its own does not say which
  // molecule holds it, and "where is this" is the first thing anybody debugging wants.
  for (const molecule of everyMolecule(lattice)) {
    molecules.push({ id: molecule.id, title: molecule.title, atoms: atomsOf(molecule).length });
    for (const instance of atomsOf(molecule)) {
      atoms.push({
        instance: instance.id,
        atom: instance.atom,
        molecule: molecule.id,
        props: instance.props,
      });
    }
  }
  return {
    lattice,
    atoms,
    cells,
    molecules,
    stage: lattice.stage ?? null,
    revision: lattice.revision,
  };
}

/** Every molecule on the page, wherever it sits, including inside a layout card. */
function* everyMolecule(lattice: Lattice) {
  for (const cell of walkCells(lattice.root)) yield* moleculesOf(cell);
}

/**
 * Run one operation as somebody.
 *
 * The order matters and is the whole design: **ask the policy first, then validate, then apply.**
 * Checking permission after validity would leak which ids exist to an actor not allowed to touch
 * them, and applying before asking would make the ledger a record of things already done.
 */
/**
 * Who a caller is when it did not say.
 *
 * Deliberately the weakest actor in the system. See `apply`.
 */
export const UNNAMED: Actor = { kind: 'agent', id: 'unnamed', attended: false };

export function control(
  read: () => Lattice,
  write: (lattice: Lattice) => void,
  policy: Policy,
): Control {
  return {
    inspect: () => inspect(read()),
    apply(operation, actor = UNNAMED) {
      const verdict = policy.decide({
        operation: `lattice.${operation.kind}`,
        consequence: CONSEQUENCE[operation.kind] ?? 'arrangement',
        actor,
        detail: { operation: operation.kind },
      });
      if (!verdict.allowed) return { ok: false, verdict, reason: 'refused' };

      const result = applyOperation(read(), operation);
      if (!result.ok) return { ok: false, reason: 'invalid', because: result.reason };
      write(result.lattice);
      return { ok: true, verdict, lattice: result.lattice };
    },
    ledger: () => policy.ledger(),
  };
}

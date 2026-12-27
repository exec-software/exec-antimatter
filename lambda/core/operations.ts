/**
 * The only way a lattice changes.
 *
 * A drag, a resize, a keystroke and an agent call all arrive here as an operation. That is the
 * rule the whole design rests on: if dragging took a shortcut through component state, what an
 * agent believes is on screen would diverge from what is on screen the first time anyone used a
 * mouse, and every feature after that would have to be built twice.
 *
 * Pure and total. Nothing throws; a refusal comes back as a value with a reason, because the
 * caller is as often a model that needs to be told what was wrong as it is a drag handler that
 * can simply ignore it.
 */
import {
  type AtomInstance, type Cell, type CellKind, type Lattice, type Molecule, type Placement,
  type SplitCell, type SplitDirection, type Stage, type StageMode, type TileArrangement,
  STAGE_MODES, TILE_ARRANGEMENTS,
  findAtom, findCell, findMolecule, isField, isMount, isSplit, isTile, moleculesOf,
  normalizeFractions, parentOf, replaceCell, walkCells,
  atomsOf,
} from './lattice';
import {
  type Bond, type Endpoint, type Port,
  alreadyBonded, compatible, wouldCycle,
} from './wiring';
import type { Rule } from './fences';

/** Where a molecule lands in a field, as fractions of the cell. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Operation =
  | { kind: 'rename'; name: string }
  /** Put a molecule into a cell. `at` is required for a field and ignored elsewhere. */
  | { kind: 'place-molecule'; cell: string; molecule: Molecule; at?: Rect; index?: number }
  | { kind: 'remove-molecule'; molecule: string }
  | { kind: 'move-molecule'; molecule: string; cell: string; at?: Rect; index?: number }
  /** Reposition or restack a molecule already in a field. */
  | { kind: 'move-placement'; molecule: string; at?: Partial<Rect>; z?: number }
  /** Divide a cell in two, keeping it as one side. */
  | {
      kind: 'split-cell'; cell: string; direction: SplitDirection;
      insert?: 'before' | 'after'; fraction?: number; as?: CellKind; id?: string;
      arrangement?: TileArrangement;
    }
  /** Remove a cell from its parent split, giving its space to the siblings. */
  | { kind: 'collapse-cell'; cell: string }
  /** Fill the surface with one card, or clear that. A view of the page, not a change to it. */
  | { kind: 'stage-molecule'; molecule: string; mode?: StageMode }
  | { kind: 'unstage-molecule'; molecule: string | null }
  /**
   * Put a whole stage back as it was.
   *
   * Here rather than a run of `stage-molecule` calls and a `set-stage-mode`, because the stage is
   * one value and restoring a held one is one act. Done as a sequence it is three operations that
   * each have to succeed, with two intermediate states nobody should be able to reach -- a stage
   * holding half its cards, and a stage in the wrong mode because the mode is set last. It would
   * also flip to `split` on the way past, since a second card arriving on a `single` stage is
   * taken to mean the person wants them side by side, which is right for somebody adding a card
   * and wrong for a restore that already knows the answer.
   *
   * Cards that no longer exist are refused rather than skipped: the caller knows which of the
   * ones it held are still there -- it has the lattice -- and a restore that quietly drops cards
   * is one that cannot tell "the view came back" from "most of the view came back".
   */
  | { kind: 'restore-stage'; stage: Stage }
  | { kind: 'set-stage-mode'; mode: StageMode }
  | { kind: 'raise-card'; molecule: string; above: boolean }
  /**
   * Put a card in front of the others in its field.
   *
   * What clicking a card means on any desktop, and separate from `raise-card`, which is "always
   * on top" -- a standing claim about one card against everything, including what is full
   * screen. This is the ordinary one: you looked at this, so it is in front now.
   */
  | { kind: 'bring-to-front'; molecule: string; reveal?: boolean }
  /**
   * Snap one card onto another: they become a cluster, which is simply a molecule with more atoms.
   * `before` puts the arriving atoms first, for a snap to the left or above.
   */
  | { kind: 'merge-molecules'; source: string; target: string; arrangement?: TileArrangement; before?: boolean }
  /** Take an atom back out of a cluster, as its own card again. */
  | { kind: 'detach-atom'; atom: string; at?: Rect }
  | { kind: 'break-molecule'; molecule: string }
  | { kind: 'gather-molecules'; molecules: readonly string[]; title?: string; id?: string }
  | { kind: 'resize-split'; cell: string; fractions: number[] }
  | { kind: 'set-arrangement'; cell: string; arrangement: TileArrangement }
  /** Change what kind of region a cell is, carrying its molecules across. */
  | { kind: 'convert-cell'; cell: string; to: CellKind; arrangement?: TileArrangement }
  | { kind: 'add-atom'; molecule: string; atom: AtomInstance; index?: number }
  | { kind: 'remove-atom'; atom: string }
  | { kind: 'set-atom-props'; atom: string; props: Record<string, unknown> }
  /**
   * Join an output to an input.
   *
   * `ports` is how the caller tells the operation what the two ends are. The lattice holds
   * instances, not specs -- it is a document, and a document that embedded the shape of every
   * atom it mentions could not be read by anything that did not also have those atoms. So the
   * surface looks the ports up in the registry and passes them in, and this stays pure.
   */
  | { kind: 'connect'; from: Endpoint; to: Endpoint; ports?: { from?: Port; to?: Port } }
  | { kind: 'disconnect'; bond: string }
  | { kind: 'set-rule'; cell: string; rule: Rule | null }
  | { kind: 'roll'; molecule: string; rolled: boolean }
  /**
   * Hide every loose card, or give them all back.
   *
   * The gesture a desktop needs and almost none have: somebody wants the surface itself, now,
   * without losing the arrangement they spent time on. Toggling rather than two operations
   * because the person is doing one thing -- and because an operation that could only hide would
   * be a trap.
   */
  | { kind: 'clear-surface'; cleared: boolean };

export type OperationKind = Operation['kind'];

export type OperationResult =
  | { ok: true; lattice: Lattice }
  | { ok: false; reason: string };

export interface ApplyOptions {
  /** Injected so tests and agents get predictable ids instead of whatever a counter is at. */
  nextId?: () => string;
  /**
   * What ports an atom declares, by its registry id.
   *
   * Injected because the declaration lives in the registry and the registry is a renderer
   * concern, while this file has to stay a pure function of a document. Without it `connect` can
   * still be called -- the caller passes the port descriptors itself, which the wiring layer
   * does because it is holding them already.
   *
   * It exists because that was the *only* way to call it, and that quietly made connecting
   * something a person could do and an agent could not. An agent has the documented endpoint
   * shape -- an atom and a port name -- and got told the connection points were "gone" when both
   * were plainly on the surface. See `connect`.
   */
  portsOf?: (atom: string) => readonly Port[] | undefined;
}

let sequence = 0;
const defaultNextId = (): string => {
  sequence += 1;
  return `lam-${Date.now().toString(36)}-${sequence.toString(36)}`;
};

const refuse = (reason: string): OperationResult => ({ ok: false, reason });

const DEFAULT_RECT: Rect = { x: 0.1, y: 0.1, width: 0.35, height: 0.35 };

const clampUnit = (value: number): number => Math.min(Math.max(value, 0), 1);

/** Keeps a placement inside the field it belongs to, whatever the caller asked for. */
/**
 * The shape a set of cards is already in, read back as a region.
 *
 * The inverse of `placesWithin`: that one turns a region into rectangles, this one turns
 * rectangles into a region. Cut the set with a straight line wherever one can pass between the
 * cards without crossing any of them, take every such line at once so three columns stay three
 * columns rather than becoming a column inside a column, then do the same to each group in the
 * other direction.
 *
 * Cards that overlap admit no cut, and a tile is the honest answer: no division describes them,
 * and inventing one would move them. That is also what makes this safe to offer for a desk
 * somebody arranged by hand rather than only for one that came apart.
 */
function regionFrom(
  places: readonly { molecule: Molecule; rect: Rect }[],
  within: Rect,
  nextId: () => string,
): Cell {
  if (places.length === 1) return { kind: 'mount', id: nextId(), molecule: places[0].molecule };

  for (const direction of ['row', 'column'] as const) {
    const near = direction === 'row'
      ? (rect: Rect) => rect.x
      : (rect: Rect) => rect.y;
    const far = direction === 'row'
      ? (rect: Rect) => rect.x + rect.width
      : (rect: Rect) => rect.y + rect.height;
    const span = direction === 'row' ? within.width : within.height;
    if (span <= 0) continue;

    const sorted = [...places].sort((a, b) => near(a.rect) - near(b.rect));
    const groups: { molecule: Molecule; rect: Rect }[][] = [];
    let group: { molecule: Molecule; rect: Rect }[] = [];
    let edge = -Infinity;
    for (const place of sorted) {
      /* A card starting past everything so far means a line can pass in front of it. */
      if (group.length > 0 && near(place.rect) >= edge - EDGE) {
        groups.push(group);
        group = [];
      }
      group.push(place);
      edge = Math.max(edge, far(place.rect));
    }
    groups.push(group);
    if (groups.length < 2) continue;

    return {
      kind: 'split', id: nextId(), direction,
      children: normalizeFractions(groups.map((members) => {
        const low = Math.min(...members.map((place) => near(place.rect)));
        const high = Math.max(...members.map((place) => far(place.rect)));
        const box: Rect = direction === 'row'
          ? { x: low, y: within.y, width: high - low, height: within.height }
          : { x: within.x, y: low, width: within.width, height: high - low };
        return { fraction: (high - low) / span, cell: regionFrom(members, box, nextId) };
      })),
    };
  }

  return { kind: 'tile', id: nextId(), arrangement: 'grid', contents: places.map((place) => place.molecule) };
}

/** Close enough to a shared boundary. Placements are fractions, and two edges meant to touch rarely do exactly. */
const EDGE = 1e-6;

/**
 * Where each card inside a region actually is, as a fraction of that region.
 *
 * Used when a layout card is broken apart: the pieces should land exactly where they already
 * appear, because a card that jumps on being ungrouped reads as a different card. Splits divide
 * by their fractions, a field already knows, and a tile is approximated by an even grid --
 * which is what a tile draws anyway.
 */
function placesWithin(cell: Cell, rect: Rect): { molecule: Molecule; rect: Rect }[] {
  if (isMount(cell)) return cell.molecule ? [{ molecule: cell.molecule, rect }] : [];
  if (isField(cell)) {
    return cell.placements.map((placement) => ({
      molecule: placement.molecule,
      rect: {
        x: rect.x + placement.x * rect.width,
        y: rect.y + placement.y * rect.height,
        width: placement.width * rect.width,
        height: placement.height * rect.height,
      },
    }));
  }
  if (isTile(cell)) {
    const across = Math.max(1, Math.ceil(Math.sqrt(cell.contents.length)));
    const down = Math.max(1, Math.ceil(cell.contents.length / across));
    return cell.contents.map((molecule, index) => ({
      molecule,
      rect: {
        x: rect.x + ((index % across) / across) * rect.width,
        y: rect.y + (Math.floor(index / across) / down) * rect.height,
        width: rect.width / across,
        height: rect.height / down,
      },
    }));
  }
  const fractions = normalizeFractions(cell.children).map((child) => child.fraction);
  const places: { molecule: Molecule; rect: Rect }[] = [];
  let along = 0;
  cell.children.forEach((child, index) => {
    const share = fractions[index];
    const part = cell.direction === 'row'
      ? { x: rect.x + along * rect.width, y: rect.y, width: share * rect.width, height: rect.height }
      : { x: rect.x, y: rect.y + along * rect.height, width: rect.width, height: share * rect.height };
    places.push(...placesWithin(child.cell, part));
    along += share;
  });
  return places;
}

export const MIN_PLACEMENT_SIZE = 0.05;

/** The paint preview and the saved placement agree on where the field ends. */
export function clampRect(rect: Rect): Rect {
  const width = Math.min(Math.max(rect.width, MIN_PLACEMENT_SIZE), 1);
  const height = Math.min(Math.max(rect.height, MIN_PLACEMENT_SIZE), 1);
  return {
    width,
    height,
    x: clampUnit(Math.min(rect.x, 1 - width)),
    y: clampUnit(Math.min(rect.y, 1 - height)),
  };
}

const topZ = (cell: { placements: Placement[] }): number =>
  cell.placements.reduce((highest, placement) => Math.max(highest, placement.z), 0) + 1;

/** Strips a molecule out of whatever cell holds it, leaving the rest of the tree shared. */
function withoutMolecule(root: Cell, moleculeId: string): Cell {
  let next = root;
  for (const cell of walkCells(root)) {
    if (isField(cell) && cell.placements.some((placement) => placement.molecule.id === moleculeId)) {
      next = replaceCell(next, cell.id, {
        ...cell,
        placements: cell.placements.filter((placement) => placement.molecule.id !== moleculeId),
      });
    } else if (isTile(cell) && cell.contents.some((molecule) => molecule.id === moleculeId)) {
      next = replaceCell(next, cell.id, {
        ...cell,
        contents: cell.contents.filter((molecule) => molecule.id !== moleculeId),
      });
    } else if (isMount(cell) && cell.molecule?.id === moleculeId) {
      next = replaceCell(next, cell.id, { ...cell, molecule: null });
    }
  }
  return next;
}

/** Puts a molecule into a cell, by whatever rule that kind of cell holds things. */
function intoCell(cell: Cell, molecule: Molecule, at: Rect | undefined, index: number | undefined): Cell | string {
  if (isSplit(cell)) return 'a split holds cells, not molecules — target one of its children';
  if (isMount(cell)) return { ...cell, molecule };
  if (isTile(cell)) {
    const contents = [...cell.contents];
    contents.splice(index ?? contents.length, 0, molecule);
    return { ...cell, contents };
  }
  const placements = [...cell.placements];
  placements.splice(index ?? placements.length, 0, {
    molecule, ...clampRect(at ?? DEFAULT_RECT), z: topZ(cell),
  });
  return { ...cell, placements };
}

/** A fresh empty cell of the requested kind, for the far side of a split. */
function blankCell(kind: CellKind, id: string, arrangement: TileArrangement = 'grid'): Cell | string {
  switch (kind) {
    case 'mount': return { kind: 'mount', id, molecule: null };
    case 'field': return { kind: 'field', id, placements: [] };
    case 'tile': return { kind: 'tile', id, arrangement, contents: [] };
    case 'split': return 'a new side starts as a region that holds something, not as another split';
    default: return `unknown cell kind ${String(kind)}`;
  }
}

/**
 * Every id in use: cells, cards and atoms together.
 *
 * One namespace, because validation enforces one -- and because a layout card arrives carrying
 * cells of its own, so placing one can collide with a cell id as easily as with a card id.
 */
function moleculeIds(lattice: Lattice): Set<string> {
  const ids = new Set<string>();
  for (const cell of walkCells(lattice.root)) {
    ids.add(cell.id);
    for (const molecule of moleculesOf(cell)) {
      ids.add(molecule.id);
      for (const atom of atomsOf(molecule)) ids.add(atom.id);
    }
  }
  return ids;
}

/** The ids a card brings with it, its own layout included. */
function idsWithin(molecule: Molecule): string[] {
  const ids = [molecule.id, ...atomsOf(molecule).map((atom) => atom.id)];
  if (molecule.layout) {
    for (const cell of walkCells(molecule.layout)) {
      ids.push(cell.id);
      for (const nested of moleculesOf(cell)) ids.push(...idsWithin(nested));
    }
  }
  return ids;
}

/** Rewrites a molecule in place, wherever it sits. */
/**
 * Change every placement on every field.
 *
 * For facts about how a card is *shown* rather than about what it holds -- rolled up, cleared
 * away. Those live on the placement, so `mapMolecule` is the wrong tool and reaching for it
 * would put a display fact inside the molecule, where it would then travel with the molecule
 * into a tile that cannot honour it.
 */
function mapPlacements(root: Cell, change: (placement: Placement) => Placement): Cell {
  let next = root;
  for (const cell of walkCells(root)) {
    if (!isField(cell)) continue;
    next = replaceCell(next, cell.id, { ...cell, placements: cell.placements.map(change) });
  }
  return next;
}

function mapMolecule(root: Cell, moleculeId: string, change: (molecule: Molecule) => Molecule): Cell {
  let next = root;
  for (const cell of walkCells(root)) {
    if (isField(cell)) {
      if (!cell.placements.some((placement) => placement.molecule.id === moleculeId)) continue;
      next = replaceCell(next, cell.id, {
        ...cell,
        placements: cell.placements.map((placement) =>
          placement.molecule.id === moleculeId ? { ...placement, molecule: change(placement.molecule) } : placement),
      });
    } else if (isTile(cell)) {
      if (!cell.contents.some((molecule) => molecule.id === moleculeId)) continue;
      next = replaceCell(next, cell.id, {
        ...cell,
        contents: cell.contents.map((molecule) => (molecule.id === moleculeId ? change(molecule) : molecule)),
      });
    } else if (isMount(cell) && cell.molecule?.id === moleculeId) {
      next = replaceCell(next, cell.id, { ...cell, molecule: change(cell.molecule) });
    }
  }
  return next;
}

export function applyOperation(
  lattice: Lattice, operation: Operation, options: ApplyOptions = {},
): OperationResult {
  const nextId = options.nextId ?? defaultNextId;
  /**
   * Builds the result, and enforces one invariant in the single place it can be enforced: a card
   * that is on the stage but no longer on the page comes off it. Removing a staged card would
   * otherwise leave the surface filled with nothing and no way back, and every operation that can
   * remove a card would have to remember to check.
   */
  const settle = (root: Cell, patch: Partial<Lattice> = {}): OperationResult => {
    const next: Lattice = { ...lattice, ...patch, root, revision: lattice.revision + 1 };
    if (next.stage) {
      const live = next.stage.molecules.filter((id) => findMolecule(next, id));
      next.stage = live.length ? { ...next.stage, molecules: live } : null;
    }
    /*
      A connection to something that is no longer there is not a connection.

      Pruned here rather than in each removal, for the same reason the stage is: there are
      several ways for an atom to leave -- removed, detached, its molecule closed, its cell
      collapsed -- and an operation that forgot to tidy up after itself would leave a bond
      pointing at nothing, which would then be drawn as a line to nowhere.
    */
    if (next.bonds?.length) {
      const kept = next.bonds.filter((bond) => findAtom(next, bond.from.atom) && findAtom(next, bond.to.atom));
      if (kept.length !== next.bonds.length) next.bonds = kept;
    }
    return { ok: true, lattice: next };
  };

  switch (operation.kind) {
    case 'rename': {
      const name = operation.name.trim();
      return name ? settle(lattice.root, { name }) : refuse('a lattice needs a name');
    }

    case 'place-molecule': {
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      const taken = moleculeIds(lattice);
      for (const id of idsWithin(operation.molecule)) {
        if (taken.has(id)) return refuse(`${id} is already on this lattice`);
      }
      /*
        A layout card carries a region instead of atoms, and is complete without them.

        `atoms ?? []` rather than `atoms`, because a caller that leaves the field out entirely is
        describing exactly that card -- and the types say the array is required, so TypeScript
        never warned anyone. It arrived as a crash inside the operation rather than as a
        refusal, which is the worst of both: no card, and no reason given. Anything reaching
        this from JSON -- an agent, a shipped arrangement, a saved document from an older
        version -- would hit it.
      */
      const atoms = [...atomsOf(operation.molecule)];
      if (!atoms.length && !operation.molecule.layout) {
        return refuse('a molecule holds at least one atom, or a layout');
      }
      const molecule: Molecule = { ...operation.molecule, atoms };
      const placed = intoCell(target, molecule, operation.at, operation.index);
      return typeof placed === 'string' ? refuse(placed) : settle(replaceCell(lattice.root, target.id, placed));
    }

    case 'remove-molecule': {
      if (!findMolecule(lattice, operation.molecule)) return refuse(`no molecule ${operation.molecule}`);
      return settle(withoutMolecule(lattice.root, operation.molecule));
    }

    case 'move-molecule': {
      const found = findMolecule(lattice, operation.molecule);
      if (!found) return refuse(`no molecule ${operation.molecule}`);
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      // Lift first, so moving within one cell reorders instead of duplicating.
      const lifted = withoutMolecule(lattice.root, operation.molecule);
      const destination = findCell({ ...lattice, root: lifted }, operation.cell);
      if (!destination) return refuse(`no cell ${operation.cell}`);
      const existing = isField(found.cell)
        ? found.cell.placements.find((placement) => placement.molecule.id === operation.molecule)
        : undefined;
      const at = operation.at ?? (existing ? { x: existing.x, y: existing.y, width: existing.width, height: existing.height } : undefined);
      const placed = intoCell(destination, found.molecule, at, operation.index);
      return typeof placed === 'string' ? refuse(placed) : settle(replaceCell(lifted, destination.id, placed));
    }

    case 'move-placement': {
      const found = findMolecule(lattice, operation.molecule);
      if (!found) return refuse(`no molecule ${operation.molecule}`);
      if (!isField(found.cell)) return refuse('only a molecule in a field has a position to move');
      const placements = found.cell.placements.map((placement) => {
        if (placement.molecule.id !== operation.molecule) return placement;
        const merged = clampRect({
          x: operation.at?.x ?? placement.x,
          y: operation.at?.y ?? placement.y,
          width: operation.at?.width ?? placement.width,
          height: operation.at?.height ?? placement.height,
        });
        return { ...placement, ...merged, z: operation.z ?? placement.z };
      });
      return settle(replaceCell(lattice.root, found.cell.id, { ...found.cell, placements }));
    }

    case 'split-cell': {
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      const fresh = blankCell(operation.as ?? 'mount', operation.id ?? nextId(), operation.arrangement);
      if (typeof fresh === 'string') return refuse(fresh);
      const fraction = Math.min(Math.max(operation.fraction ?? 0.5, 0.05), 0.95);
      const kept = { cell: target, fraction: 1 - fraction };
      const added = { cell: fresh, fraction };
      const split: SplitCell = {
        kind: 'split',
        id: nextId(),
        direction: operation.direction,
        children: operation.insert === 'before' ? [added, kept] : [kept, added],
      };
      return settle(replaceCell(lattice.root, target.id, split));
    }

    case 'stage-molecule': {
      if (!findMolecule(lattice, operation.molecule)) return refuse(`no card ${operation.molecule}`);
      const already = lattice.stage?.molecules ?? [];
      if (already.includes(operation.molecule) && !operation.mode) {
        return refuse(`${operation.molecule} is already full screen`);
      }
      const molecules = already.includes(operation.molecule)
        ? already
        : [...already, operation.molecule];
      /*
       * A second card arriving on a `single` stage means the stage has to become something else,
       * and splitting is the arrangement that treats them equally. Asking first would be asking
       * about the obvious; the mode is one click away in either direction afterwards.
       */
      const mode = operation.mode
        ?? (molecules.length > 1 && (lattice.stage?.mode ?? 'single') === 'single' ? 'split' : lattice.stage?.mode)
        ?? 'single';
      return settle(lattice.root, { stage: { molecules, mode } });
    }

    case 'unstage-molecule': {
      if (!lattice.stage) return refuse('nothing is full screen');
      if (operation.molecule === null) return settle(lattice.root, { stage: null });
      if (!lattice.stage.molecules.includes(operation.molecule)) {
        return refuse(`${operation.molecule} is not full screen`);
      }
      const molecules = lattice.stage.molecules.filter((id) => id !== operation.molecule);
      return settle(lattice.root, {
        stage: molecules.length ? { ...lattice.stage, molecules } : null,
      });
    }

    case 'restore-stage': {
      const { molecules, mode } = operation.stage;
      if (!molecules.length) return refuse('a stage with no cards is not a stage');
      if (!STAGE_MODES.includes(mode)) return refuse(`unknown mode ${mode}`);
      const seen = new Set<string>();
      for (const id of molecules) {
        if (!findMolecule(lattice, id)) return refuse(`no card ${id}`);
        if (seen.has(id)) return refuse(`${id} twice`);
        seen.add(id);
      }
      return settle(lattice.root, { stage: { molecules: [...molecules], mode } });
    }

    case 'set-stage-mode': {
      if (!lattice.stage) return refuse('nothing is full screen');
      if (!STAGE_MODES.includes(operation.mode)) return refuse(`unknown mode ${operation.mode}`);
      return settle(lattice.root, { stage: { ...lattice.stage, mode: operation.mode } });
    }

    case 'bring-to-front': {
      const found = findMolecule(lattice, operation.molecule);
      if (!found) return refuse(`no card ${operation.molecule}`);
      if (!isField(found.cell)) return refuse('only a card on a free page can be brought forward');
      /*
        Renumbered rather than given a bigger number.

        The obvious implementation is z = highest + 1, and it works until you notice that a long
        session counts upwards forever and writes those numbers into the saved arrangement. The
        order is what matters, never the values, so the order is what gets stored: everything
        keeps its relative position and the named card goes last.
      */
      const order = found.cell.placements
        .filter((placement) => placement.molecule.id !== operation.molecule)
        .sort((a, b) => a.z - b.z);
      const depth = new Map(order.map((placement, index) => [placement.molecule.id, index + 1]));
      // A press raises the card before its release. Keep the DOM order stable so the
      // browser delivers the click and preserves focus on the control that was pressed.
      const root = replaceCell(lattice.root, found.cell.id, {
        ...found.cell,
        placements: found.cell.placements.map((placement) => ({ ...placement,
          z: depth.get(placement.molecule.id) ?? order.length + 1,
          ...(operation.reveal && placement.molecule.id === operation.molecule ? { cleared: false } : {}),
        })),
      });
      return settle(root);
    }

    case 'raise-card': {
      const found = findMolecule(lattice, operation.molecule);
      if (!found) return refuse(`no card ${operation.molecule}`);
      if (!isField(found.cell)) return refuse('only a card on a free page can be raised');
      const root = replaceCell(lattice.root, found.cell.id, {
        ...found.cell,
        placements: found.cell.placements.map((placement) => (
          placement.molecule.id === operation.molecule
            ? { ...placement, above: operation.above }
            : placement
        )),
      });
      return settle(root);
    }

    case 'merge-molecules': {
      if (operation.source === operation.target) return refuse('a card cannot snap to itself');
      const source = findMolecule(lattice, operation.source);
      if (!source) return refuse(`no card ${operation.source}`);
      const target = findMolecule(lattice, operation.target);
      if (!target) return refuse(`no card ${operation.target}`);
      // A layout card holds a region rather than atoms, so there is nothing to merge into it
      // without silently throwing one of the two away.
      if (source.molecule.layout || target.molecule.layout) {
        return refuse('a layout card holds a region, so it does not snap together with a card');
      }
      const arriving = atomsOf(source.molecule);
      const lifted = withoutMolecule(lattice.root, operation.source);
      return settle(mapMolecule(lifted, operation.target, (molecule) => ({
        ...molecule,
        atoms: operation.before ? [...arriving, ...atomsOf(molecule)] : [...atomsOf(molecule), ...arriving],
        arrangement: operation.arrangement ?? molecule.arrangement ?? 'stack',
      })));
    }

    case 'detach-atom': {
      const found = findAtom(lattice, operation.atom);
      if (!found) return refuse(`no atom ${operation.atom}`);
      if (atomsOf(found.molecule).length < 2) return refuse('that card is already on its own');
      const atom = atomsOf(found.molecule).find((entry) => entry.id === operation.atom)!;
      const thinned = mapMolecule(lattice.root, found.molecule.id, (molecule) => ({
        ...molecule, atoms: atomsOf(molecule).filter((entry) => entry.id !== operation.atom),
      }));
      // findCell takes a lattice; here the tree has already been changed, so walk that.
      const cell = [...walkCells(thinned)].find((entry) => entry.id === found.cell.id);
      if (!cell) return refuse(`no cell ${found.cell.id}`);
      const placed = intoCell(cell, {
        id: `${operation.atom}-card`,
        title: found.molecule.title,
        atoms: [atom],
      }, operation.at as Rect | undefined, undefined);
      return typeof placed === 'string' ? refuse(placed) : settle(replaceCell(thinned, cell.id, placed));
    }

    case 'break-molecule': {
      const found = findMolecule(lattice, operation.molecule);
      if (!found) return refuse(`no card ${operation.molecule}`);
      const inside = found.molecule.layout;
      /*
        The inverse of `merge-molecules`, and the reason it had to exist: cards could be put
        together and never taken apart. A layout card is the application as one thing; breaking
        it gives the desktop back, with the same pieces where they already were.

        A card of atoms is a different question with a different answer -- `detach-atom` pulls
        one piece out of it -- so this says so rather than doing something approximate.
      */
      if (!inside) {
        return refuse(atomsOf(found.molecule).length > 1
          ? 'that card holds atoms; pull one out of it instead'
          : 'that card is a single piece already');
      }
      const parts = placesWithin(inside, { x: 0, y: 0, width: 1, height: 1 });
      if (parts.length === 0) return refuse('there is nothing inside that card to break out');

      const host = found.cell;
      const lifted = withoutMolecule(lattice.root, operation.molecule);
      const standing = [...walkCells(lifted)].find((cell) => cell.id === host.id);
      if (!standing) return refuse(`no cell ${host.id}`);

      if (isField(standing)) {
        /* Mapped into the space the card itself occupied, so nothing moves on screen. */
        const was = isField(host)
          ? host.placements.find((placement) => placement.molecule.id === operation.molecule)
          : undefined;
        const frame: Rect = was
          ? { x: was.x, y: was.y, width: was.width, height: was.height }
          : { x: 0, y: 0, width: 1, height: 1 };
        const base = topZ(standing);
        const placements: Placement[] = parts.map((part, index) => ({
          molecule: part.molecule,
          ...clampRect({
            x: frame.x + part.rect.x * frame.width,
            y: frame.y + part.rect.y * frame.height,
            width: part.rect.width * frame.width,
            height: part.rect.height * frame.height,
          }),
          z: base + index,
        }));
        return settle(replaceCell(lifted, standing.id, {
          ...standing, placements: [...standing.placements, ...placements],
        }));
      }

      if (isTile(standing)) {
        return settle(replaceCell(lifted, standing.id, {
          ...standing, contents: [...standing.contents, ...parts.map((part) => part.molecule)],
        }));
      }

      // A mount holds one card, so there is nowhere for the pieces to go but on top of each other.
      return refuse(`this region holds one card and that one holds ${parts.length}; make the region free first`);
    }

    case 'gather-molecules': {
      /*
        The inverse of `break-molecule`, and the other half of the same gesture: a desk you can
        take apart and not put back is a desk you take apart once. Break then gather, with
        nothing moved in between, returns the card it started as -- which is the property worth
        having, and the reason the arrangement is read off the cards rather than chosen.
      */
      const wanted = [...new Set(operation.molecules)];
      if (wanted.length < 2) return refuse('putting one card together is what it already is');

      const hosts = new Set<string>();
      const places: { molecule: Molecule; rect: Rect }[] = [];
      for (const id of wanted) {
        const found = findMolecule(lattice, id);
        if (!found) return refuse(`no card ${id}`);
        if (!isField(found.cell)) return refuse(`${id} is in a region that arranges its own contents`);
        hosts.add(found.cell.id);
        const placement = found.cell.placements.find((entry) => entry.molecule.id === id)!;
        places.push({
          molecule: found.molecule,
          rect: { x: placement.x, y: placement.y, width: placement.width, height: placement.height },
        });
      }
      if (hosts.size > 1) return refuse('those cards are not on the same page');

      const host = findCell(lattice, [...hosts][0]);
      if (!host || !isField(host)) return refuse('those cards are not on a page that places them freely');

      /* The new card takes exactly the space the set took, so nothing on the page moves. */
      const frame: Rect = {
        x: Math.min(...places.map((place) => place.rect.x)),
        y: Math.min(...places.map((place) => place.rect.y)),
        width: 0, height: 0,
      };
      frame.width = Math.max(...places.map((place) => place.rect.x + place.rect.width)) - frame.x;
      frame.height = Math.max(...places.map((place) => place.rect.y + place.rect.height)) - frame.y;

      const z = Math.max(...host.placements
        .filter((placement) => wanted.includes(placement.molecule.id))
        .map((placement) => placement.z));

      const inside = regionFrom(
        places.map((place) => ({
          molecule: place.molecule,
          rect: {
            x: (place.rect.x - frame.x) / (frame.width || 1),
            y: (place.rect.y - frame.y) / (frame.height || 1),
            width: place.rect.width / (frame.width || 1),
            height: place.rect.height / (frame.height || 1),
          },
        })),
        { x: 0, y: 0, width: 1, height: 1 },
        nextId,
      );

      /* A caller-chosen id that is already on the lattice would make two cards one card. */
      if (operation.id) {
        const taken = moleculeIds(lattice);
        for (const id of wanted) taken.delete(id);
        if (taken.has(operation.id)) return refuse(`${operation.id} is already on this lattice`);
      }

      const names = places.map((place) => place.molecule.title ?? place.molecule.id);
      const molecule: Molecule = {
        id: operation.id ?? nextId(),
        /* Named for what is in it, because nothing here knows what the set used to be called. */
        title: operation.title ?? (names.length > 3 ? `${names.slice(0, 3).join(' \u00b7 ')}\u2026` : names.join(' \u00b7 ')),
        layout: inside,
      };

      let thinned = lattice.root;
      for (const id of wanted) thinned = withoutMolecule(thinned, id);
      const standing = [...walkCells(thinned)].find((cell) => cell.id === host.id);
      if (!standing || !isField(standing)) return refuse(`no page ${host.id}`);
      return settle(replaceCell(thinned, standing.id, {
        ...standing,
        placements: [...standing.placements, { molecule, ...clampRect(frame), z }],
      }));
    }

    case 'collapse-cell': {
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      const parent = parentOf(lattice, operation.cell);
      if (!parent) return refuse('the root cell has nothing to collapse into');
      const remaining = parent.children.filter((child) => child.cell.id !== operation.cell);
      // A split with one child is not a split: it becomes that child, which is what someone
      // closing the last pane of a division means.
      if (remaining.length === 1) return settle(replaceCell(lattice.root, parent.id, remaining[0].cell));
      return settle(replaceCell(lattice.root, parent.id, { ...parent, children: normalizeFractions(remaining) }));
    }

    case 'resize-split': {
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      if (!isSplit(target)) return refuse(`${operation.cell} is a ${target.kind}, which has no divisions to size`);
      if (operation.fractions.length !== target.children.length) {
        return refuse(`${target.children.length} fractions expected, got ${operation.fractions.length}`);
      }
      const children = normalizeFractions(
        target.children.map((child, index) => ({ ...child, fraction: operation.fractions[index] })));
      return settle(replaceCell(lattice.root, target.id, { ...target, children }));
    }

    case 'set-arrangement': {
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      if (!TILE_ARRANGEMENTS.includes(operation.arrangement)) {
        return refuse(`arrangement is one of ${TILE_ARRANGEMENTS.join(', ')}`);
      }
      if (!isTile(target)) return refuse(`${operation.cell} is a ${target.kind}; only a tile arranges its contents`);
      return settle(replaceCell(lattice.root, target.id, { ...target, arrangement: operation.arrangement }));
    }

    case 'convert-cell': {
      const target = findCell(lattice, operation.cell);
      if (!target) return refuse(`no cell ${operation.cell}`);
      if (operation.to === 'split') return refuse('use split-cell to divide a region');
      if (target.kind === operation.to) return settle(lattice.root);
      if (isSplit(target)) return refuse('collapse the divisions before changing what the region is');
      const carried = moleculesOf(target);
      if (operation.to === 'mount' && carried.length > 1) {
        return refuse(`a mount holds one molecule and this region holds ${carried.length}`);
      }
      let converted: Cell;
      if (operation.to === 'mount') {
        converted = { kind: 'mount', id: target.id, molecule: carried[0] ?? null };
      } else if (operation.to === 'tile') {
        converted = {
          kind: 'tile', id: target.id,
          arrangement: operation.arrangement ?? (isTile(target) ? target.arrangement : 'grid'),
          contents: carried,
        };
      } else {
        // Arriving in a field, molecules need positions. Lay them out in a readable row rather
        // than stacking them all at the origin, where they would look like one.
        const across = Math.ceil(Math.sqrt(Math.max(carried.length, 1)));
        converted = {
          kind: 'field', id: target.id,
          placements: carried.map((molecule, index) => ({
            molecule,
            ...clampRect({
              x: (index % across) / across,
              y: Math.floor(index / across) / across,
              width: 1 / across,
              height: 1 / across,
            }),
            z: index + 1,
          })),
        };
      }
      return settle(replaceCell(lattice.root, target.id, converted));
    }

    case 'add-atom': {
      const found = findMolecule(lattice, operation.molecule);
      if (!found) return refuse(`no molecule ${operation.molecule}`);
      if (moleculeIds(lattice).has(operation.atom.id)) {
        return refuse(`${operation.atom.id} is already on this lattice`);
      }
      return settle(mapMolecule(lattice.root, operation.molecule, (molecule) => {
        const atoms = [...atomsOf(molecule)];
        atoms.splice(operation.index ?? atoms.length, 0, operation.atom);
        return { ...molecule, atoms };
      }));
    }

    case 'remove-atom': {
      const found = findAtom(lattice, operation.atom);
      if (!found) return refuse(`no atom ${operation.atom}`);
      // Removing the last atom removes the molecule: an empty molecule is not a legal lattice,
      // and leaving a titled husk behind would be a thing on screen with nothing in it. A layout
      // card is the exception -- its region is its content, so it survives losing every atom.
      if (atomsOf(found.molecule).length === 1 && !found.molecule.layout) {
        return settle(withoutMolecule(lattice.root, found.molecule.id));
      }
      return settle(mapMolecule(lattice.root, found.molecule.id, (molecule) => ({
        ...molecule, atoms: atomsOf(molecule).filter((atom) => atom.id !== operation.atom),
      })));
    }

    case 'set-rule': {
      const cell = findCell(lattice, operation.cell);
      if (!cell) return refuse(`no cell ${operation.cell}`);
      if (cell.kind !== 'tile') return refuse('only a region that arranges its own contents can take a rule');
      const next: Cell = { ...cell, rule: operation.rule ?? undefined };
      return settle(replaceCell(lattice.root, cell.id, next));
    }

    case 'roll': {
      let found = false;
      const root = mapPlacements(lattice.root, (placement) => {
        if (placement.molecule.id !== operation.molecule) return placement;
        found = true;
        return { ...placement, rolled: operation.rolled };
      });
      // Only a card in a field can roll up: one in a tile or a mount has no title bar of its own
      // to roll up into, and rolling it would leave a hole its neighbours would reflow around.
      return found ? settle(root) : refuse(`${operation.molecule} is not a card on a field`);
    }

    case 'clear-surface': {
      return settle(mapPlacements(lattice.root, (placement) => (
        placement.cleared === operation.cleared ? placement : { ...placement, cleared: operation.cleared }
      )));
    }

    case 'connect': {
      const bonds = lattice.bonds ?? [];
      if (!findAtom(lattice, operation.from.atom)) return refuse(`no atom ${operation.from.atom}`);
      if (!findAtom(lattice, operation.to.atom)) return refuse(`no atom ${operation.to.atom}`);
      // Joining the same two things twice is a no-op rather than an error: somebody dragging a
      // connection onto a target that already has it meant the thing that is already true.
      if (alreadyBonded(bonds, operation.from, operation.to)) return { ok: true, lattice };

      /*
        Ports resolved from the registry when the caller did not bring them.

        The wiring layer passes them because it has them in hand; anything else -- an agent, a
        shipped arrangement, a command -- names an atom and a port and expects that to be enough,
        because that is what an endpoint *is*. It was not enough, and the refusal said the points
        were gone rather than that it had not been told what they were, which sent the reader
        looking at the surface instead of at the call.
      */
      const portOn = (endpoint: Endpoint, given: Port | undefined): Port | undefined => {
        if (given) return given;
        const found = findAtom(lattice, endpoint.atom);
        if (!found) return undefined;
        return options.portsOf?.(found.atom.atom)?.find((port) => port.id === endpoint.port);
      };
      const fromPort = portOn(operation.from, operation.ports?.from);
      const toPort = portOn(operation.to, operation.ports?.to);
      if (!fromPort) return refuse(`${operation.from.atom} has no port called ${operation.from.port}`);
      if (!toPort) return refuse(`${operation.to.atom} has no port called ${operation.to.port}`);

      const fit = compatible(fromPort, toPort, bonds, operation.to);
      if (!fit.compatible) return refuse(fit.because);
      if (wouldCycle(bonds, operation.from, operation.to)) {
        return refuse('that would make a loop, and values here are pushed rather than pulled');
      }
      const bond: Bond = {
        id: `b-${operation.from.atom}-${operation.from.port}-${operation.to.atom}-${operation.to.port}`,
        from: operation.from,
        to: operation.to,
      };
      return settle(lattice.root, { bonds: [...bonds, bond] });
    }

    case 'disconnect': {
      const bonds = lattice.bonds ?? [];
      if (!bonds.some((bond) => bond.id === operation.bond)) return refuse(`no connection ${operation.bond}`);
      return settle(lattice.root, { bonds: bonds.filter((bond) => bond.id !== operation.bond) });
    }

    case 'set-atom-props': {
      const found = findAtom(lattice, operation.atom);
      if (!found) return refuse(`no atom ${operation.atom}`);
      return settle(mapMolecule(lattice.root, found.molecule.id, (molecule) => ({
        ...molecule,
        atoms: atomsOf(molecule).map((atom) =>
          (atom.id === operation.atom ? { ...atom, props: { ...operation.props } } : atom)),
      })));
    }

    default:
      return refuse(`unknown operation ${String((operation as { kind: string }).kind)}`);
  }
}

/** Applies several operations, stopping at the first refusal and reporting which one it was. */
export function applyOperations(
  lattice: Lattice, operations: Operation[], options: ApplyOptions = {},
): OperationResult | { ok: false; reason: string; at: number } {
  let current = lattice;
  for (let index = 0; index < operations.length; index += 1) {
    const result = applyOperation(current, operations[index], options);
    if (!result.ok) return { ...result, at: index };
    current = result.lattice;
  }
  return { ok: true, lattice: current };
}

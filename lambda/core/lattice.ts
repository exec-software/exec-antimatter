/**
 * The lattice: Lambda's arrangement, as data.
 *
 * Plain values only. No React, no DOM, no Node — not for tidiness, but because Antimatter Next
 * has to read this format from Matrix, and anything that reaches for a platform here becomes
 * something that has to be reimplemented there. See `lambda/docs/LAM-0001-the-lattice.md`.
 *
 * Every node carries an id. Ids are the addresses an agent works in: "put the queue beside the
 * chat" becomes an operation naming cells, and a cell whose id changed when the user dragged
 * something would make every saved instruction stale.
 */

import type { Bond } from './wiring';
import type { Rule } from './fences';

export const LATTICE_VERSION = 1 as const;

export type SplitDirection = 'row' | 'column';

/**
 * How a tile cell arranges what it holds.
 *
 * The names match the existing plugin band's `BAND_ARRANGEMENTS` on purpose: the band already
 * tiles widgets four ways, honeycomb included, and a second vocabulary for the same four shapes
 * would be two things to keep in step for no gain.
 */
export const TILE_ARRANGEMENTS = ['stack', 'columns', 'grid', 'hex'] as const;
export type TileArrangement = (typeof TILE_ARRANGEMENTS)[number];

/** One placed instance of a registered atom, with the props it was placed with. */
export interface AtomInstance {
  id: string;
  /** Registry id of the atom type. Many instances of one type is the normal case. */
  atom: string;
  /** Validated against the atom's declared schema when it is placed. */
  props: Record<string, unknown>;
}

/**
 * The atoms on a card, for either kind of card.
 *
 * One reader for a field that is genuinely absent on a layout card, so no caller has to remember
 * which kind it is holding.
 */
export function atomsOf(molecule: Molecule): readonly AtomInstance[] {
  return molecule.atoms ?? [];
}

/** Atoms bound into one thing that moves, resizes and is saved together. */
export interface Molecule {
  id: string;
  title?: string;
  /**
   * The atoms, if this card holds atoms.
   *
   * Optional, because a layout card holds a region instead and genuinely has none. It was
   * required, and every layout card had to carry an empty array to say so -- a shape that is
   * true of nothing, written down to satisfy a type.
   *
   * That was not free. `place-molecule` crashed rather than refused when the field was left out,
   * and nothing warned anyone, because the type promised an array that the data did not always
   * have. Anything arriving as JSON -- an agent, a shipped arrangement, a saved document -- hit
   * it. Read this through `atomsOf`, which answers for both kinds of card.
   */
  atoms?: AtomInstance[];
  /** How a multi-atom molecule lays its own atoms out. Single-atom molecules ignore it. */
  arrangement?: TileArrangement;
  /**
   * A layout card: a card that holds a region of its own.
   *
   * This is what lets a dashboard house other dashboards. The recursion deliberately runs through
   * the card rather than only through the cell tree, because on the page a card is the unit you
   * move, and a card holding a split has to move as one thing. Every traversal below descends into
   * it, so an operation addressed to a cell inside a layout card is the same operation as anywhere
   * else -- splitting, resizing and placing all work in there without a line of special code.
   */
  layout?: Cell;
}

export interface SplitChild {
  cell: Cell;
  /** Share of the split's long axis, 0–1. Children of one split sum to 1. */
  fraction: number;
}

/** Recursive tiling: the IDE and Visual Basic lineage, where every pixel is accounted for. */
export interface SplitCell {
  kind: 'split';
  id: string;
  direction: SplitDirection;
  children: SplitChild[];
}

/**
 * A free placement inside a field.
 *
 * Coordinates are fractions of the cell, not pixels. A layout saved on an ultrawide has to open
 * on a laptop as the same arrangement rather than as a pile in the top-left corner, and a
 * fraction is also what lets an agent say "the left third" without knowing the display.
 */
export interface Placement {
  molecule: Molecule;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Stacking order within the field. Overlap is allowed; this decides what wins. */
  z: number;
  /**
   * Keep this card above anything on the stage.
   *
   * The Linux window manager's "always on top", and here for the same reason: full screen on this
   * surface is not exclusive, so there has to be a way to say which things get to interrupt it.
   */
  above?: boolean;
  /**
   * Collapsed to its own title.
   *
   * A region you are not using now but have not finished with. The alternative people actually
   * use is moving it off the bottom of the screen, which loses it -- and the thing they wanted
   * was to stop looking at it, not to stop having it.
   *
   * On the placement rather than the molecule, because it is a fact about how this card is being
   * shown on this surface and not about what it contains.
   */
  rolled?: boolean;
  /**
   * Hidden by the clear-the-surface gesture.
   *
   * Distinct from `rolled`, which somebody did to one card deliberately. This is done to
   * everything at once and undone the same way, so it must not be confused with a per-card
   * choice -- clearing and then restoring has to give back exactly the surface you had,
   * including which cards were rolled up.
   */
  cleared?: boolean;
}

/** Dashboard's lineage: put it where you want it, overlap allowed. */
export interface FieldCell {
  kind: 'field';
  id: string;
  placements: Placement[];
}

/**
 * A region that arranges its own contents by rule.
 *
 * The part neither ancestor had. Adding a ninth gauge to a honeycomb should reflow it, not ask
 * the person where the ninth gauge goes.
 */
export interface TileCell {
  kind: 'tile';
  id: string;
  arrangement: TileArrangement;
  contents: Molecule[];
  /**
   * An order this region maintains, rather than one somebody established once.
   *
   * Absent means things sit where they were put, which is the default: a rule takes the ordering
   * away from the person, and that is something to opt into for a region having decided this is
   * one where you would rather not think about it. See `fences.ts`.
   */
  rule?: Rule;
}

/** One molecule filling the cell. The degenerate case, so a single pane needs no wrapper. */
export interface MountCell {
  kind: 'mount';
  id: string;
  molecule: Molecule | null;
}

export const STAGE_MODES = ['single', 'split', 'pip'] as const;

/**
 * How several full-screen things share the surface.
 *
 * `single` is one card and the whole surface. `split` gives each an equal column, which is the
 * useful arrangement for two things being compared or watched together. `pip` gives the first the
 * surface and insets the rest in a corner, which is the useful arrangement for one thing being
 * done and another being kept an eye on.
 */
export type StageMode = (typeof STAGE_MODES)[number];

export interface Stage {
  /** The cards filling the surface, in order. The first is the principal one under `pip`. */
  molecules: string[];
  mode: StageMode;
}

export type Cell = SplitCell | FieldCell | TileCell | MountCell;
export type CellKind = Cell['kind'];

export interface Lattice {
  /**
   * What is filling the surface, if anything is.
   *
   * Full screen is a view of the page, not a change to it: a staged card keeps its place and its
   * size, and leaving the stage puts it back without anything having to be remembered. That
   * matters most for the case it exists to serve -- on Anomalous an application or a game opens
   * as a card, and going full screen is how something built for a whole window gets one.
   *
   * It holds a list rather than one id because more than one thing can be full screen at once,
   * which is what `mode` is for, and because the stage is not exclusive: cards marked `above`
   * draw over it, the way a window manager lets you raise something over a full-screen window.
   */
  stage?: Stage | null;
  /**
   * What is wired to what.
   *
   * In the document rather than beside it, because a connection is part of the arrangement in
   * exactly the way a card's position is: somebody made it, it is saved with the view, it is
   * undone with the undo stack, and reopening the view brings it back. The wiring layer is a
   * lens onto this, not a separate document -- see LAM-0008.
   */
  bonds?: Bond[];
  version: typeof LATTICE_VERSION;
  id: string;
  name: string;
  /** Bumped by every applied operation, so a stale editor can be told it is stale. */
  revision: number;
  root: Cell;
}

export const isSplit = (cell: Cell): cell is SplitCell => cell.kind === 'split';
export const isField = (cell: Cell): cell is FieldCell => cell.kind === 'field';
export const isTile = (cell: Cell): cell is TileCell => cell.kind === 'tile';
export const isMount = (cell: Cell): cell is MountCell => cell.kind === 'mount';

/** Children of a cell, in document order. A field's children come from its placements. */
export function childCells(cell: Cell): Cell[] {
  const direct = isSplit(cell) ? cell.children.map((child) => child.cell) : [];
  const nested = moleculesOf(cell).flatMap((molecule) => (molecule.layout ? [molecule.layout] : []));
  return [...direct, ...nested];
}

/**
 * Rebuilds a cell with every molecule passed through `fn`, sharing whatever did not change.
 *
 * The one place that knows how each kind of region stores its molecules, so nothing else has to.
 */
export function mapMolecules(cell: Cell, fn: (molecule: Molecule) => Molecule): Cell {
  if (isField(cell)) {
    let changed = false;
    const placements = cell.placements.map((placement) => {
      const molecule = fn(placement.molecule);
      if (molecule === placement.molecule) return placement;
      changed = true;
      return { ...placement, molecule };
    });
    return changed ? { ...cell, placements } : cell;
  }
  if (isTile(cell)) {
    let changed = false;
    const contents = cell.contents.map((molecule) => {
      const next = fn(molecule);
      if (next !== molecule) changed = true;
      return next;
    });
    return changed ? { ...cell, contents } : cell;
  }
  if (isMount(cell) && cell.molecule) {
    const molecule = fn(cell.molecule);
    return molecule === cell.molecule ? cell : { ...cell, molecule };
  }
  return cell;
}

export function moleculesOf(cell: Cell): Molecule[] {
  if (isField(cell)) return cell.placements.map((placement) => placement.molecule);
  if (isTile(cell)) return [...cell.contents];
  if (isMount(cell)) return cell.molecule ? [cell.molecule] : [];
  return [];
}

/** Every cell in the tree, parents before children. */
export function* walkCells(cell: Cell): Generator<Cell> {
  yield cell;
  for (const child of childCells(cell)) yield* walkCells(child);
}

export function findCell(lattice: Lattice, id: string): Cell | null {
  for (const cell of walkCells(lattice.root)) if (cell.id === id) return cell;
  return null;
}

export function parentOf(lattice: Lattice, id: string): SplitCell | null {
  for (const cell of walkCells(lattice.root)) {
    if (isSplit(cell) && cell.children.some((child) => child.cell.id === id)) return cell;
  }
  return null;
}

export function findMolecule(lattice: Lattice, id: string): { molecule: Molecule; cell: Cell } | null {
  for (const cell of walkCells(lattice.root)) {
    for (const molecule of moleculesOf(cell)) if (molecule.id === id) return { molecule, cell };
  }
  return null;
}

export function findAtom(lattice: Lattice, id: string): { atom: AtomInstance; molecule: Molecule; cell: Cell } | null {
  for (const cell of walkCells(lattice.root)) {
    for (const molecule of moleculesOf(cell)) {
      for (const atom of atomsOf(molecule)) if (atom.id === id) return { atom, molecule, cell };
    }
  }
  return null;
}

/** Every atom instance on the lattice. What an agent is shown when it asks what is on screen. */
export function allAtoms(lattice: Lattice): AtomInstance[] {
  const found: AtomInstance[] = [];
  for (const cell of walkCells(lattice.root)) {
    for (const molecule of moleculesOf(cell)) found.push(...atomsOf(molecule));
  }
  return found;
}

/**
 * Rebuilds the tree with one cell replaced.
 *
 * Structural sharing is not an optimisation here: React decides what to re-render from identity,
 * so a cell that did not change must stay the same object or dragging one gauge repaints every
 * panel on the surface.
 */
export function replaceCell(root: Cell, id: string, next: Cell): Cell {
  if (root.id === id) return next;
  if (!isSplit(root)) {
    // A layout card holds a region, so the cell being replaced may be inside one.
    return mapMolecules(root, (molecule) => {
      if (!molecule.layout) return molecule;
      const replaced = replaceCell(molecule.layout, id, next);
      return replaced === molecule.layout ? molecule : { ...molecule, layout: replaced };
    });
  }
  let changed = false;
  const children = root.children.map((child) => {
    const replaced = replaceCell(child.cell, id, next);
    if (replaced !== child.cell) changed = true;
    return replaced === child.cell ? child : { ...child, cell: replaced };
  });
  return changed ? { ...root, children } : root;
}

const FRACTION_EPSILON = 0.001;

/** Splits renormalize rather than refuse: a rounding error must not make a layout unopenable. */
export function normalizeFractions(children: SplitChild[]): SplitChild[] {
  const positive = children.map((child) => (Number.isFinite(child.fraction) && child.fraction > 0 ? child.fraction : 0));
  const total = positive.reduce((sum, value) => sum + value, 0);
  if (total <= 0) {
    const even = 1 / Math.max(children.length, 1);
    return children.map((child) => ({ ...child, fraction: even }));
  }
  return children.map((child, index) => ({ ...child, fraction: positive[index] / total }));
}

export interface ValidationProblem {
  path: string;
  problem: string;
}

/**
 * Checks a lattice from outside this process — a preset file, a saved layout, an agent's proposal.
 *
 * Reports every problem rather than the first, because the caller is usually a person or a model
 * about to fix them, and one at a time turns that into a conversation.
 */
export function validateLattice(value: unknown): ValidationProblem[] {
  const problems: ValidationProblem[] = [];
  const lattice = value as Partial<Lattice> | null;
  if (!lattice || typeof lattice !== 'object') return [{ path: '', problem: 'not an object' }];
  if (lattice.version !== LATTICE_VERSION) {
    problems.push({ path: 'version', problem: `expected ${LATTICE_VERSION}` });
  }
  if (typeof lattice.id !== 'string' || !lattice.id) problems.push({ path: 'id', problem: 'missing' });
  if (typeof lattice.name !== 'string') problems.push({ path: 'name', problem: 'missing' });
  if (!Number.isSafeInteger(lattice.revision) || (lattice.revision ?? -1) < 0) {
    problems.push({ path: 'revision', problem: 'not a non-negative integer' });
  }
  if (!lattice.root || typeof lattice.root !== 'object') {
    problems.push({ path: 'root', problem: 'missing' });
    return problems;
  }

  const seen = new Set<string>();
  const claim = (id: unknown, path: string): void => {
    if (typeof id !== 'string' || !id) {
      problems.push({ path, problem: 'missing id' });
      return;
    }
    if (seen.has(id)) problems.push({ path, problem: `duplicate id ${id}` });
    seen.add(id);
  };

  const checkMolecule = (molecule: Molecule, path: string): void => {
    claim(molecule?.id, `${path}.id`);
    if (molecule?.layout) checkCell(molecule.layout, `${path}.layout`);
    const atoms = Array.isArray(molecule?.atoms) ? molecule.atoms : [];
    if (!atoms.length) {
      // A layout card carries a region instead of atoms, and is complete without them.
      if (!molecule?.layout) {
        problems.push({ path: `${path}.atoms`, problem: 'a molecule holds at least one atom, or a layout' });
      }
      return;
    }
    atoms.forEach((atom, index) => {
      claim(atom?.id, `${path}.atoms[${index}].id`);
      if (typeof atom?.atom !== 'string' || !atom.atom) {
        problems.push({ path: `${path}.atoms[${index}].atom`, problem: 'missing registry id' });
      }
      if (atom?.props && typeof atom.props !== 'object') {
        problems.push({ path: `${path}.atoms[${index}].props`, problem: 'not an object' });
      }
    });
  };

  const checkStage = (): void => {
    const stage = lattice?.stage;
    if (!stage) return;
    if (!Array.isArray(stage.molecules)) {
      problems.push({ path: 'stage.molecules', problem: 'not a list' });
      return;
    }
    if (!STAGE_MODES.includes(stage.mode)) {
      problems.push({ path: 'stage.mode', problem: `unknown mode ${String(stage.mode)}` });
    }
    const staged = new Set<string>();
    stage.molecules.forEach((id, index) => {
      // Checked after the walk, so `seen` holds every id on the page.
      if (!seen.has(id)) problems.push({ path: `stage.molecules[${index}]`, problem: `no card ${id}` });
      if (staged.has(id)) problems.push({ path: `stage.molecules[${index}]`, problem: `${id} twice` });
      staged.add(id);
    });
  };

  const checkCell = (cell: Cell, path: string): void => {
    claim(cell?.id, `${path}.id`);
    switch (cell?.kind) {
      case 'split': {
        if (cell.direction !== 'row' && cell.direction !== 'column') {
          problems.push({ path: `${path}.direction`, problem: 'row or column' });
        }
        if (!Array.isArray(cell.children) || cell.children.length < 2) {
          problems.push({ path: `${path}.children`, problem: 'a split has at least two children' });
          return;
        }
        const total = cell.children.reduce((sum, child) => sum + (child?.fraction ?? 0), 0);
        if (Math.abs(total - 1) > FRACTION_EPSILON) {
          problems.push({ path: `${path}.children`, problem: `fractions sum to ${total.toFixed(3)}, not 1` });
        }
        cell.children.forEach((child, index) => checkCell(child.cell, `${path}.children[${index}].cell`));
        return;
      }
      case 'field': {
        if (!Array.isArray(cell.placements)) {
          problems.push({ path: `${path}.placements`, problem: 'not an array' });
          return;
        }
        cell.placements.forEach((placement, index) => {
          const where = `${path}.placements[${index}]`;
          for (const key of ['x', 'y', 'width', 'height'] as const) {
            const number = placement?.[key];
            if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 1) {
              problems.push({ path: `${where}.${key}`, problem: 'a fraction of the cell, 0 to 1' });
            }
          }
          checkMolecule(placement?.molecule, `${where}.molecule`);
        });
        return;
      }
      case 'tile': {
        if (!TILE_ARRANGEMENTS.includes(cell.arrangement)) {
          problems.push({ path: `${path}.arrangement`, problem: TILE_ARRANGEMENTS.join(', ') });
        }
        if (!Array.isArray(cell.contents)) {
          problems.push({ path: `${path}.contents`, problem: 'not an array' });
          return;
        }
        cell.contents.forEach((molecule, index) => checkMolecule(molecule, `${path}.contents[${index}]`));
        return;
      }
      case 'mount': {
        if (cell.molecule) checkMolecule(cell.molecule, `${path}.molecule`);
        return;
      }
      default:
        problems.push({ path: `${path}.kind`, problem: 'split, field, tile or mount' });
    }
  };

  checkCell(lattice.root as Cell, 'root');
  checkStage();
  return problems;
}

/** An empty lattice: one mount holding nothing, which is a legal arrangement and a usable start. */
export function emptyLattice(id: string, name: string, rootId = `${id}-root`): Lattice {
  return { version: LATTICE_VERSION, id, name, revision: 0, root: { kind: 'mount', id: rootId, molecule: null } };
}

/**
 * Is anything hidden by the clear-the-surface gesture?
 *
 * Asked rather than remembered. A remembered flag and the page disagree the moment anything else
 * places a card -- an agent, a shipped arrangement, a command -- and then the gesture that is
 * supposed to give everything back hides the one new thing instead.
 */
export function anyCleared(lattice: Lattice): boolean {
  for (const cell of walkCells(lattice.root)) {
    if (cell.kind === 'field' && cell.placements.some((placement) => placement.cleared)) return true;
  }
  return false;
}

/**
 * Is an atom of this kind on the surface *and* visible?
 *
 * The visibility is the point. `clear-surface` hides every loose card, which includes a bar card
 * -- and the chrome bar stands down when a bar card exists. Asked without the visibility, those
 * two facts combine into no bar at all: the card hidden, the chrome still standing down, and the
 * only way back a chord you would have to already know.
 *
 * So the question the shell actually wants is not "does a bar exist" but "can I see one", which
 * is the same rule the clear gesture itself follows: ask the page, not a flag.
 */
export function visibleAtom(lattice: Lattice, atom: string): boolean {
  for (const cell of walkCells(lattice.root)) {
    if (cell.kind === 'field') {
      for (const placement of cell.placements) {
        if (placement.cleared) continue;
        if (atomsOf(placement.molecule).some((one) => one.atom === atom)) return true;
        if (placement.molecule.layout && within(placement.molecule.layout, atom)) return true;
      }
      continue;
    }
    for (const molecule of moleculesOf(cell)) {
      if (atomsOf(molecule).some((one) => one.atom === atom)) return true;
    }
  }
  return false;
}

/** The same question inside a layout card's own region, where nothing can be cleared. */
function within(cell: Cell, atom: string): boolean {
  for (const inner of walkCells(cell)) {
    for (const molecule of moleculesOf(inner)) {
      if (atomsOf(molecule).some((one) => one.atom === atom)) return true;
    }
  }
  return false;
}

/** The first free region in an arrangement, which is where a tool lands when nothing was chosen. */
export function firstFieldOf(lattice: Lattice): string | null {
  for (const cell of walkCells(lattice.root)) if (cell.kind === 'field') return cell.id;
  return null;
}

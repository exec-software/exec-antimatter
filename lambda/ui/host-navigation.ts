import type { HostNavigationRequest } from '../../renderer/src/chatSurface';
import type { AtomSpec } from '../core/atom';
import { atomsOf, findCell, moleculesOf, type Cell, type Lattice, type Molecule } from '../core/lattice';
import type { Operation } from '../core/operations';

export type NavigationRequest = HostNavigationRequest | { kind: 'atom'; id: string; cell?: string };

export const atomIdForPage = (id: string): string => `antimatter.page.${id}`;

export function atomForHostNavigation(request: NavigationRequest, catalogue: readonly AtomSpec[]): AtomSpec | undefined {
  if (request.kind === 'tool') {
    return catalogue.find((spec) => spec.supersedes?.includes(request.id))
      ?? catalogue.find((spec) => spec.id === `panel.${request.id}`);
  }
  const id = request.kind === 'page' ? atomIdForPage(request.id) : request.id;
  return catalogue.find((spec) => spec.id === id);
}

interface Frame {
  cell: Cell;
  molecule: Molecule;
}

/** A hosted atom can live inside another card. Reveal its ancestors without moving it. */
function cardPath(cell: Cell, atom: string): Frame[] | null {
  if (cell.kind === 'split') {
    for (const child of cell.children) {
      const found = cardPath(child.cell, atom);
      if (found) return found;
    }
  }
  for (const molecule of moleculesOf(cell)) {
    if (atomsOf(molecule).some((entry) => entry.atom === atom)) return [{ cell, molecule }];
    if (molecule.layout) {
      const nested = cardPath(molecule.layout, atom);
      if (nested) return [{ cell, molecule }, ...nested];
    }
  }
  return null;
}

function coreField(cell: Cell): string | undefined {
  if (cell.kind === 'field') return cell.id;
  if (cell.kind !== 'split') return undefined;
  for (const child of cell.children) {
    const field = coreField(child.cell);
    if (field) return field;
  }
  return undefined;
}

function revealExisting(lattice: Lattice, path: Frame[], toggle: boolean): { operations: Operation[]; card: string | null } {
  const stage = lattice.stage?.molecules ?? [];
  let stagedAt = -1;
  path.forEach(({ molecule }, index) => { if (stage.includes(molecule.id)) stagedAt = index; });
  const top = path[0];
  const topPlacement = top.cell.kind === 'field'
    ? top.cell.placements.find(({ molecule }) => molecule.id === top.molecule.id)
    : undefined;
  const operations: Operation[] = [];

  // The terminal shortcut may put away its own card. Leave layouts containing other atoms intact.
  if (toggle && path.length === 1 && atomsOf(top.molecule).length === 1) {
    if (stagedAt === 0) operations.push({ kind: 'unstage-molecule', molecule: top.molecule.id });
    if (topPlacement && !topPlacement.rolled && !topPlacement.cleared &&
        (stagedAt === 0 || stage.length === 0 || topPlacement.above)) {
      operations.push({ kind: 'roll', molecule: top.molecule.id, rolled: true });
    }
    if (operations.length) return { operations, card: null };
  }

  if (stage.length && stagedAt < 0) {
    if (topPlacement && !topPlacement.above) {
      operations.push({ kind: 'raise-card', molecule: top.molecule.id, above: true });
    } else if (!topPlacement) {
      operations.push({ kind: 'stage-molecule', molecule: top.molecule.id });
    }
  }
  for (const { cell, molecule } of path.slice(stagedAt + 1)) {
    if (cell.kind !== 'field') continue;
    const placement = cell.placements.find((entry) => entry.molecule.id === molecule.id);
    if (placement?.rolled) operations.push({ kind: 'roll', molecule: molecule.id, rolled: false });
    operations.push({ kind: 'bring-to-front', molecule: molecule.id, reveal: true });
  }
  return { operations, card: path[Math.max(0, stagedAt)].molecule.id };
}

export function planHostNavigation(
  lattice: Lattice,
  request: NavigationRequest,
  spec: AtomSpec,
  stamp: string,
): { operations: Operation[]; card: string | null } {
  if (request.kind !== 'atom' || !spec.repeatable) {
    const existing = cardPath(lattice.root, spec.id);
    if (existing) return revealExisting(lattice, existing, request.kind === 'tool' && request.toggle === true);
  }

  const operations: Operation[] = [];
  const preferred = request.kind === 'atom' && request.cell ? findCell(lattice, request.cell) : null;
  const stage = lattice.stage?.molecules ?? [];
  // A staged card covers the Core. Put launched cards in an outer field where they can rise over it.
  const canPlaceInSelected = preferred && preferred.kind !== 'split' &&
    (preferred.kind !== 'mount' || !preferred.molecule) && !stage.length;
  let cell = canPlaceInSelected ? preferred.id : coreField(lattice.root);
  const root = lattice.root;
  if (!cell && ((root.kind === 'mount' && !root.molecule) || (root.kind === 'tile' && root.contents.length === 0))) {
    cell = root.id;
    operations.push({ kind: 'convert-cell', cell, to: 'field' });
  }
  const addsRegion = cell === undefined;
  if (!cell) {
    cell = `host-field-${stamp}`;
    operations.push({ kind: 'split-cell', cell: lattice.root.id, id: cell, direction: 'row', as: 'field', fraction: 0.45 });
  }
  const molecule = `host-card-${stamp}`;
  operations.push({
    kind: 'place-molecule', cell,
    molecule: { id: molecule, title: spec.title, atoms: [{ id: `host-atom-${stamp}`, atom: spec.id, props: {} }] },
    at: addsRegion ? { x: 0.025, y: 0.05, width: 0.95, height: 0.9 }
      : { x: 0.22, y: 0.13, width: spec.size.width, height: spec.size.height },
  });
  if (stage.length) operations.push({ kind: 'raise-card', molecule, above: true });
  return { operations, card: molecule };
}

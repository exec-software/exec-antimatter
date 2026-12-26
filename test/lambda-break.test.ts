/**
 * Taking a card apart.
 *
 * Cards could be snapped together and never separated, so a page assembled into one card was a
 * page you could not get back. These are written against the two ways that goes wrong: pieces
 * that land somewhere other than where they already appeared, and a refusal that leaves the
 * lattice half-changed.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { applyOperation } from '../lambda/core/operations';
import { type Cell, type Lattice, type Molecule, findMolecule, isField, validateLattice } from '../lambda/core/lattice';

const piece = (id: string): Molecule => ({ id, title: id, atoms: [{ id: `${id}-atom`, atom: 'test.piece', props: {} }] });

/** The shipped shape: a rail beside a column of transcript and composer, all inside one card. */
const application = (): Molecule => ({
  id: 'm-app',
  title: 'Antimatter',
  layout: {
    kind: 'split', id: 'c-root', direction: 'row',
    children: [
      { fraction: 0.2, cell: { kind: 'mount', id: 'c-rail', molecule: piece('m-rail') } },
      {
        fraction: 0.8,
        cell: {
          kind: 'split', id: 'c-centre', direction: 'column',
          children: [
            { fraction: 0.75, cell: { kind: 'mount', id: 'c-top', molecule: piece('m-top') } },
            { fraction: 0.25, cell: { kind: 'mount', id: 'c-bottom', molecule: piece('m-bottom') } },
          ],
        },
      },
    ],
  },
});

const desktop = (molecule: Molecule, at = { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }): Lattice => ({
  version: 1, id: 'test', name: 'Test', revision: 1,
  root: { kind: 'field', id: 'c-desktop', placements: [{ molecule, ...at, z: 1 }] },
});

const brokenOpen = (lattice: Lattice) => applyOperation(lattice, { kind: 'break-molecule', molecule: 'm-app' });
const field = (cell: Cell) => { assert.ok(isField(cell)); return cell; };
const close = (a: number, b: number, why: string) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a} vs ${b}`);

test('a card of pieces becomes its pieces', () => {
  const result = brokenOpen(desktop(application()));
  assert.ok(result.ok, result.ok ? '' : result.reason);
  if (!result.ok) return;

  const root = field(result.lattice.root);
  assert.deepEqual(root.placements.map((placement) => placement.molecule.id), ['m-rail', 'm-top', 'm-bottom']);
  assert.equal(findMolecule(result.lattice, 'm-app'), null, 'the card that held them is gone');
  assert.deepEqual(validateLattice(result.lattice), []);
});

test('nothing moves on screen: each piece lands where it already was', () => {
  const result = brokenOpen(desktop(application(), { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }));
  assert.ok(result.ok);
  if (!result.ok) return;

  const by = new Map(field(result.lattice.root).placements.map((placement) => [placement.molecule.id, placement]));

  /* The rail was the left fifth of a card at x=0.1 spanning 0.8 of the page. */
  close(by.get('m-rail')!.x, 0.1, 'rail left edge');
  close(by.get('m-rail')!.width, 0.8 * 0.2, 'rail width');
  close(by.get('m-rail')!.height, 0.6, 'the rail ran the full height');

  /* The transcript was three quarters of the column beside it. */
  close(by.get('m-top')!.x, 0.1 + 0.8 * 0.2, 'transcript left edge');
  close(by.get('m-top')!.y, 0.2, 'transcript top');
  close(by.get('m-top')!.height, 0.6 * 0.75, 'transcript height');

  /* And the composer sat under it, not at the top of the page. */
  close(by.get('m-bottom')!.y, 0.2 + 0.6 * 0.75, 'composer top');
  close(by.get('m-bottom')!.height, 0.6 * 0.25, 'composer height');
});

test('the pieces stack above whatever was already on the page', () => {
  const lattice = desktop(application());
  (lattice.root as { placements: { z: number }[] }).placements.push(
    { molecule: piece('m-note'), x: 0, y: 0, width: 0.2, height: 0.2, z: 9 } as never,
  );
  const result = brokenOpen(lattice);
  assert.ok(result.ok);
  if (!result.ok) return;

  const placements = field(result.lattice.root).placements;
  const note = placements.find((placement) => placement.molecule.id === 'm-note')!;
  for (const id of ['m-rail', 'm-top', 'm-bottom']) {
    const part = placements.find((placement) => placement.molecule.id === id)!;
    assert.ok(part.z > note.z, `${id} should arrive in front of what was already there`);
  }
});

test('a card of atoms says which gesture it wants instead', () => {
  const lattice = desktop({ id: 'm-app', title: 'Two', atoms: [
    { id: 'a', atom: 'test.one', props: {} }, { id: 'b', atom: 'test.two', props: {} },
  ] });
  const result = brokenOpen(lattice);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.reason, /pull one out of it/, 'a refusal that only says no is a refusal nobody learns from');
});

test('a single piece is told it is already one', () => {
  const result = brokenOpen(desktop(piece('m-app')));
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.reason, /already/);
});

test('a region that holds one card refuses, and says what to do about it', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'mount', id: 'c-only', molecule: application() },
  };
  const result = brokenOpen(lattice);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.reason, /make the region free first/);
});

test('a refusal changes nothing', () => {
  const before = desktop(piece('m-app'));
  const snapshot = JSON.stringify(before);
  brokenOpen(before);
  assert.equal(JSON.stringify(before), snapshot, 'the lattice handed in is never edited in place');
});

test('breaking apart inside a tiled region hands the pieces to the tile', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'tile', id: 'c-tiles', arrangement: 'grid', contents: [piece('m-other'), application()] },
  };
  const result = brokenOpen(lattice);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  if (!result.ok) return;
  const root = result.lattice.root as { contents: Molecule[] };
  assert.deepEqual(root.contents.map((molecule) => molecule.id), ['m-other', 'm-rail', 'm-top', 'm-bottom']);
  assert.deepEqual(validateLattice(result.lattice), []);
});

test('a card holding a field keeps the arrangement inside it', () => {
  const inner: Molecule = {
    id: 'm-app', title: 'Dash',
    layout: { kind: 'field', id: 'c-inner', placements: [
      { molecule: piece('m-one'), x: 0, y: 0, width: 0.5, height: 1, z: 1 },
      { molecule: piece('m-two'), x: 0.5, y: 0.5, width: 0.5, height: 0.5, z: 2 },
    ] },
  };
  const result = brokenOpen(desktop(inner, { x: 0, y: 0, width: 1, height: 1 }));
  assert.ok(result.ok);
  if (!result.ok) return;
  const by = new Map(field(result.lattice.root).placements.map((placement) => [placement.molecule.id, placement]));
  close(by.get('m-two')!.x, 0.5, 'a card inside a field keeps its own place');
  close(by.get('m-two')!.height, 0.5, 'and its own size');
});

/*
 * And putting them back.
 *
 * The property worth having is that the two are one gesture: break a card apart, move nothing,
 * put the pieces together, and you have the card you started with. Everything else about
 * gathering follows from reading the arrangement off the cards rather than choosing one.
 */

const gathered = (lattice: Lattice, ids: string[], title?: string) =>
  applyOperation(lattice, { kind: 'gather-molecules', molecules: ids, title, id: 'm-app' });

/** The same tree, ignoring the ids the operation invents for its regions. */
const shape = (cell: Cell): unknown => {
  if (cell.kind === 'mount') return { mount: cell.molecule?.id };
  if (cell.kind === 'split') {
    return {
      direction: cell.direction,
      children: cell.children.map((child) => ({
        fraction: Math.round(child.fraction * 1000) / 1000,
        cell: shape(child.cell),
      })),
    };
  }
  if (cell.kind === 'tile') return { tile: cell.contents.map((molecule) => molecule.id) };
  return { field: cell.placements.map((placement) => placement.molecule.id) };
};

test('break it apart, put it back, and it is the card you started with', () => {
  const before = desktop(application());
  const open = applyOperation(before, { kind: 'break-molecule', molecule: 'm-app' });
  assert.ok(open.ok);
  if (!open.ok) return;

  const again = gathered(open.lattice, ['m-rail', 'm-top', 'm-bottom'], 'Antimatter');
  assert.ok(again.ok, again.ok ? '' : again.reason);
  if (!again.ok) return;

  const was = findMolecule(before, 'm-app')!.molecule;
  const now = findMolecule(again.lattice, 'm-app')!.molecule;
  assert.deepEqual(shape(now.layout!), shape(was.layout!), 'the same rail beside the same column');
  assert.equal(now.title, 'Antimatter');

  /* And in the same place, so the page looks exactly as it did. */
  const back = field(again.lattice.root).placements[0];
  const start = field(before.root).placements[0];
  for (const side of ['x', 'y', 'width', 'height'] as const) close(back[side], start[side], side);
});

test('three cards in a row become one split with three children, not a split inside a split', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'field', id: 'c-desktop', placements: [
      { molecule: piece('m-a'), x: 0, y: 0, width: 0.25, height: 1, z: 1 },
      { molecule: piece('m-b'), x: 0.25, y: 0, width: 0.25, height: 1, z: 2 },
      { molecule: piece('m-c'), x: 0.5, y: 0, width: 0.5, height: 1, z: 3 },
    ] },
  };
  const result = gathered(lattice, ['m-a', 'm-b', 'm-c']);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  if (!result.ok) return;

  assert.deepEqual(shape(findMolecule(result.lattice, 'm-app')!.molecule.layout!), {
    direction: 'row',
    children: [
      { fraction: 0.25, cell: { mount: 'm-a' } },
      { fraction: 0.25, cell: { mount: 'm-b' } },
      { fraction: 0.5, cell: { mount: 'm-c' } },
    ],
  });
});

test('cards that overlap are tiled, because no division describes them', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'field', id: 'c-desktop', placements: [
      { molecule: piece('m-a'), x: 0.1, y: 0.1, width: 0.5, height: 0.5, z: 1 },
      { molecule: piece('m-b'), x: 0.3, y: 0.3, width: 0.5, height: 0.5, z: 2 },
    ] },
  };
  const result = gathered(lattice, ['m-a', 'm-b']);
  assert.ok(result.ok, result.ok ? '' : result.reason);
  if (!result.ok) return;
  assert.deepEqual(shape(findMolecule(result.lattice, 'm-app')!.molecule.layout!), { tile: ['m-a', 'm-b'] });
});

test('it names itself after what is in it, since nothing knows what the set was called', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'field', id: 'c-desktop', placements: [
      { molecule: { ...piece('m-a'), title: 'Clock' }, x: 0, y: 0, width: 0.5, height: 1, z: 1 },
      { molecule: { ...piece('m-b'), title: 'Notes' }, x: 0.5, y: 0, width: 0.5, height: 1, z: 2 },
    ] },
  };
  const result = gathered(lattice, ['m-a', 'm-b']);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(findMolecule(result.lattice, 'm-app')!.molecule.title, 'Clock \u00b7 Notes');
});

test('the card left on the page is the only one, and the lattice is still legal', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'field', id: 'c-desktop', placements: [
      { molecule: piece('m-a'), x: 0, y: 0, width: 0.5, height: 1, z: 1 },
      { molecule: piece('m-b'), x: 0.5, y: 0, width: 0.5, height: 1, z: 2 },
      { molecule: piece('m-keep'), x: 0.2, y: 0.8, width: 0.2, height: 0.2, z: 9 },
    ] },
  };
  const result = gathered(lattice, ['m-a', 'm-b']);
  assert.ok(result.ok);
  if (!result.ok) return;

  assert.deepEqual(
    field(result.lattice.root).placements.map((placement) => placement.molecule.id).sort(),
    ['m-app', 'm-keep'],
    'a card nobody named is left where it was',
  );
  assert.deepEqual(validateLattice(result.lattice), []);
});

test('one card is already together, and cards on different pages are not a set', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'split', id: 'c-root', direction: 'row', children: [
      { fraction: 0.5, cell: { kind: 'field', id: 'c-left', placements: [
        { molecule: piece('m-a'), x: 0, y: 0, width: 1, height: 1, z: 1 }] } },
      { fraction: 0.5, cell: { kind: 'field', id: 'c-right', placements: [
        { molecule: piece('m-b'), x: 0, y: 0, width: 1, height: 1, z: 1 }] } },
    ] },
  };
  const alone = applyOperation(lattice, { kind: 'gather-molecules', molecules: ['m-a'] });
  assert.equal(alone.ok, false);
  if (!alone.ok) assert.match(alone.reason, /already is/);

  const apart = gathered(lattice, ['m-a', 'm-b']);
  assert.equal(apart.ok, false);
  if (!apart.ok) assert.match(apart.reason, /not on the same page/);
});

test('an id already on the lattice is refused rather than duplicated', () => {
  const lattice: Lattice = {
    version: 1, id: 'test', name: 'Test', revision: 1,
    root: { kind: 'field', id: 'c-desktop', placements: [
      { molecule: piece('m-a'), x: 0, y: 0, width: 0.5, height: 1, z: 1 },
      { molecule: piece('m-b'), x: 0.5, y: 0, width: 0.5, height: 1, z: 2 },
      { molecule: piece('m-keep'), x: 0, y: 0, width: 0.1, height: 0.1, z: 3 },
    ] },
  };
  const result = applyOperation(lattice,
    { kind: 'gather-molecules', molecules: ['m-a', 'm-b'], id: 'm-keep' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /already on this lattice/);

  /* But reusing the id of a card being gathered is fine: it is going away. */
  const reuse = applyOperation(lattice,
    { kind: 'gather-molecules', molecules: ['m-a', 'm-b'], id: 'm-a' });
  assert.equal(reuse.ok, true);
});

test('gathering a card that already holds a region nests it, rather than flattening it', () => {
  const lattice = desktop(application(), { x: 0, y: 0, width: 0.5, height: 1 });
  (lattice.root as { placements: unknown[] }).placements.push(
    { molecule: piece('m-side'), x: 0.5, y: 0, width: 0.5, height: 1, z: 2 } as never,
  );
  const result = applyOperation(lattice,
    { kind: 'gather-molecules', molecules: ['m-app', 'm-side'], title: 'Both', id: 'm-both' });
  assert.ok(result.ok, result.ok ? '' : result.reason);
  if (!result.ok) return;

  const outer = findMolecule(result.lattice, 'm-both')!.molecule;
  assert.equal(outer.title, 'Both');
  const first = (outer.layout as { children: { cell: Cell }[] }).children[0].cell;
  assert.equal(first.kind, 'mount', 'the application stays one card inside the new one');
  assert.deepEqual(validateLattice(result.lattice), []);
});

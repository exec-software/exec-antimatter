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

/**
 * The shelf of saved arrangements: walking it, and describing what is on it.
 *
 * Both of these are reachable by a key press that cannot see what it will land on, so they are
 * the parts worth having in a test rather than in a click.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addView, describeView, libraryOf, neighbourView, openView, renameView, searchViews,
} from '../lambda/core/library';
import type { Lattice } from '../lambda/core/lattice';

const emptyLattice = (name: string): Lattice => ({
  version: 1,
  name,
  root: { kind: 'mount', id: 'cell-root', molecule: null },
  bonds: [],
  revision: 0,
});

/** A shelf of three, with the first one open. */
function shelf() {
  let library = libraryOf(emptyLattice('one'), 'one');
  library = addView(library, 'two', emptyLattice('two'));
  library = addView(library, 'three', emptyLattice('three'));
  return openView(library, library.views[0].id);
}

const nameAt = (library: ReturnType<typeof shelf>, step: number): string => {
  const id = neighbourView(library, step);
  return library.views.find((view) => view.id === id)!.name;
};

test('a flick goes one step along the shelf, in either direction', () => {
  const library = shelf();
  assert.equal(nameAt(library, 1), 'two');
  assert.equal(nameAt(openView(library, library.views[1].id), 1), 'three');
  assert.equal(nameAt(openView(library, library.views[2].id), -1), 'two');
});

test('the shelf is a ring, so the chord always goes somewhere', () => {
  // Stopping at the end would mean the same chord works going one way and does nothing coming
  // back, which reads as a broken key rather than as an edge.
  const library = shelf();
  assert.equal(nameAt(library, -1), 'three', 'back from the first reaches the last');
  assert.equal(nameAt(openView(library, library.views[2].id), 1), 'one', 'forward from the last comes round');
});

test('a step bigger than the shelf still lands on the shelf', () => {
  const library = shelf();
  assert.equal(nameAt(library, 7), 'two');
  assert.equal(nameAt(library, -7), 'three');
});

test('one arrangement has no neighbour but itself', () => {
  const library = libraryOf(emptyLattice('only'), 'only');
  assert.equal(neighbourView(library, 1), library.activeId);
  assert.equal(neighbourView(library, -1), library.activeId);
});

test('an active id naming nothing lands on the first, not the second', () => {
  const library = { ...shelf(), activeId: 'view-that-is-gone' };
  assert.equal(nameAt(library, 1), 'one', 'counting from a place that does not exist skips a real one');
});

test('a description can be written, and emptied', () => {
  const library = shelf();
  const id = library.views[1].id;
  const described = describeView(library, id, '  the morning read-through  ');
  assert.equal(described.views[1].note, 'the morning read-through', 'trimmed, as typed');

  const emptied = describeView(described, id, '   ');
  assert.equal('note' in emptied.views[1], false, 'an empty note is absent, not an empty string');
});

test('emptying a name is refused where emptying a note is not', () => {
  // A name is how an arrangement is referred to and must be something. A note is a thing you can
  // be finished with. The asymmetry is deliberate, so it is written down here.
  const library = shelf();
  const id = library.views[1].id;
  assert.equal(renameView(library, id, '   ').views[1].name, 'two');
  assert.equal(describeView(library, id, '   ').views[1].note, undefined);
});

test('an arrangement is findable by what it is for', () => {
  // The whole point of the field: `searchViews` has ranked on it since the shelf existed, and
  // nothing could write one, so every arrangement was searchable by a description none had.
  const library = shelf();
  const described = describeView(library, library.views[1].id, 'invoices and the bank feed');
  const found = searchViews(described, 'invoices');
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'two');
});

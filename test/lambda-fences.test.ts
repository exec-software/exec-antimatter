import assert from 'node:assert/strict';
import test from 'node:test';
import { arrange, grouped, kindOf, nameOf } from '../lambda/core/fences';
import type { Molecule } from '../lambda/core/lattice';

const m = (id: string, atom: string, title?: string): Molecule => ({
  id, title, atoms: [{ id: `${id}-a`, atom, props: {} }],
});

const contents: Molecule[] = [
  m('m1', 'lambda.chat.transcript', 'Transcript'),
  m('m2', 'lambda.clock', 'Clock'),
  m('m3', 'lambda.chat.composer', 'Away'),
  m('m4', 'lambda.note', 'Beta'),
];

test('no rule means things sit where they were put', () => {
  assert.deepEqual(arrange(contents, undefined).map((x) => x.id), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(arrange(contents, { sort: 'placed' }).map((x) => x.id), ['m1', 'm2', 'm3', 'm4']);
});

test('arranging never mutates what it was given', () => {
  // The displayed order is derived from the contents rather than stored beside them, so there is
  // no second copy to fall out of step -- which only holds if this is true.
  const before = contents.map((x) => x.id);
  arrange(contents, { sort: 'name' });
  assert.deepEqual(contents.map((x) => x.id), before);
});

test('by name, alphabetically', () => {
  assert.deepEqual(arrange(contents, { sort: 'name' }).map((x) => x.title), ['Away', 'Beta', 'Clock', 'Transcript']);
});

test('by kind, and within a kind by name', () => {
  // A group whose members are in arrival order is only half-tidy.
  const order = arrange(contents, { sort: 'kind' }).map((x) => x.title);
  assert.deepEqual(order, ['Away', 'Transcript', 'Clock', 'Beta']);
});

test('newest first', () => {
  assert.deepEqual(arrange(contents, { sort: 'newest' }).map((x) => x.id), ['m4', 'm3', 'm2', 'm1']);
});

test('a kind drops the last segment only when two would remain', () => {
  assert.equal(kindOf(m('x', 'lambda.chat.transcript')), 'lambda.chat');
  // Not 'lambda': every native atom is a lambda, so that would be one group and no grouping.
  assert.equal(kindOf(m('x', 'lambda.clock')), 'lambda.clock');
  assert.equal(kindOf(m('x', 'doom')), 'doom');
  assert.equal(kindOf({ id: 'x', atoms: [] } as unknown as Molecule), 'region');
});

test('a name falls back to the atom when there is no title', () => {
  assert.equal(nameOf(m('x', 'lambda.clock')), 'lambda.clock');
  assert.equal(nameOf(m('x', 'lambda.clock', 'Clock')), 'Clock');
});

test('without headings everything is one run', () => {
  const groups = grouped(contents, { sort: 'kind' });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].heading, undefined);
  assert.equal(groups[0].contents.length, 4);
});

test('headings divide the kinds, in the arranged order', () => {
  const groups = grouped(contents, { sort: 'kind', heading: true });
  assert.deepEqual(groups.map((g) => g.heading), ['lambda.chat', 'lambda.clock', 'lambda.note']);
  assert.deepEqual(groups[0].contents.map((x) => x.title), ['Away', 'Transcript']);
});

test('headings are ignored unless sorting by kind', () => {
  // Headings over a name sort would cut the alphabet into arbitrary pieces.
  assert.equal(grouped(contents, { sort: 'name', heading: true }).length, 1);
});

test('an empty region groups to nothing rather than an empty heading', () => {
  assert.deepEqual(grouped([], { sort: 'kind', heading: true }), []);
});

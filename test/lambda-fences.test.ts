import assert from 'node:assert/strict';
import test from 'node:test';
import { arrange, grouped, kindOf, nameOf } from '../lambda/core/fences';
import { emptyLattice, visibleAtom, type Lattice, type Molecule } from '../lambda/core/lattice';
import { applyOperation } from '../lambda/core/operations';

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

test('clearing the surface cannot leave you with no bar', () => {
  /*
    The lockout this guards: a bar card makes the chrome bar stand down, and clearing the surface
    hides the bar card. Asked as "is there a bar" both are true at once and there is no bar on
    screen at all. Asked as "can I see one", clearing gives the chrome back.
  */
  const withBar: Lattice = {
    ...emptyLattice('t', 'Test'),
    root: {
      kind: 'field', id: 'f',
      placements: [{
        x: 0, y: 0, width: 0.5, height: 0.1, z: 1,
        molecule: { id: 'm-bar', atoms: [{ id: 'a-bar', atom: 'lambda.bar', props: {} }] },
      }],
    },
  };
  assert.equal(visibleAtom(withBar, 'lambda.bar'), true);

  const cleared = applyOperation(withBar, { kind: 'clear-surface', cleared: true });
  assert.ok(cleared.ok);
  if (!cleared.ok) return;
  assert.equal(visibleAtom(cleared.lattice, 'lambda.bar'), false, 'so the chrome bar comes back');
});

test('an atom inside a layout card counts as on the surface', () => {
  // A bar placed inside a dashboard is still a bar you can see.
  const nested: Lattice = {
    ...emptyLattice('t', 'Test'),
    root: {
      kind: 'field', id: 'f',
      placements: [{
        x: 0, y: 0, width: 0.5, height: 0.5, z: 1,
        molecule: {
          id: 'm-holder',
          layout: {
            kind: 'mount', id: 'c',
            molecule: { id: 'm-bar', atoms: [{ id: 'a-bar', atom: 'lambda.bar', props: {} }] },
          },
        },
      }],
    },
  };
  assert.equal(visibleAtom(nested, 'lambda.bar'), true);
});

function desk(ids: string[]): Lattice {
  return {
    ...emptyLattice('t', 'Test'),
    root: {
      kind: 'field', id: 'f',
      placements: ids.map((id, index) => ({
        x: 0, y: 0, width: 0.3, height: 0.3, z: index + 1,
        molecule: { id, atoms: [{ id: `${id}-a`, atom: 'lambda.clock', props: {} }] },
      })),
    },
  };
}

const order = (lattice: Lattice): string[] => {
  const root = lattice.root;
  if (root.kind !== 'field') return [];
  return [...root.placements].sort((a, b) => a.z - b.z).map((p) => p.molecule.id);
};

test('bringing a card to the front keeps everything else in order', () => {
  const result = applyOperation(desk(['a', 'b', 'c']), { kind: 'bring-to-front', molecule: 'a' });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.deepEqual(order(result.lattice), ['b', 'c', 'a']);
  assert.equal(result.lattice.root.kind, 'field');
  if (result.lattice.root.kind === 'field') {
    assert.deepEqual(result.lattice.root.placements.map((placement) => placement.molecule.id), ['a', 'b', 'c']);
  }
});

test('a card brought to the front twice is not moved the second time', () => {
  const once = applyOperation(desk(['a', 'b', 'c']), { kind: 'bring-to-front', molecule: 'c' });
  assert.ok(once.ok);
  if (!once.ok) return;
  const twice = applyOperation(once.lattice, { kind: 'bring-to-front', molecule: 'c' });
  assert.ok(twice.ok);
  if (!twice.ok) return;
  assert.deepEqual(order(twice.lattice), ['a', 'b', 'c']);
});

test('depth numbers stay small however often you click', () => {
  /*
    The implementation this rules out is z = highest + 1, which works and counts upwards forever,
    writing ever-larger numbers into a saved arrangement. Only the order means anything.
  */
  let lattice = desk(['a', 'b', 'c']);
  for (let click = 0; click < 50; click += 1) {
    const result = applyOperation(lattice, { kind: 'bring-to-front', molecule: click % 2 ? 'a' : 'b' });
    assert.ok(result.ok);
    if (!result.ok) return;
    lattice = result.lattice;
  }
  const root = lattice.root;
  assert.equal(root.kind, 'field');
  if (root.kind !== 'field') return;
  assert.deepEqual([...root.placements].map((p) => p.z).sort((x, y) => x - y), [1, 2, 3]);
});

test('a card in a mount cannot be brought forward, and says so', () => {
  const mounted: Lattice = {
    ...emptyLattice('t', 'Test'),
    root: {
      kind: 'mount', id: 'm',
      molecule: { id: 'only', atoms: [{ id: 'only-a', atom: 'lambda.clock', props: {} }] },
    },
  };
  const result = applyOperation(mounted, { kind: 'bring-to-front', molecule: 'only' });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.reason, /free page/);
});

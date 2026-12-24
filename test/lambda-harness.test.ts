/**
 * Reading back what you just did.
 *
 * The harness predicts the result of each change and hands that out until the store catches up,
 * because React settles on its own schedule and an agent that cannot read back its own work is
 * an agent building on a surface that does not exist. These tests are about when it stops.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createHarness } from '../lambda/ui/harness';
import { type Lattice, emptyLattice } from '../lambda/core/lattice';
import { applyOperation, type Operation } from '../lambda/core/operations';

/** A store that commits when told to, the way React does and nothing else here does. */
function store(initial: Lattice) {
  let committed = initial;
  let pending = initial;
  return {
    read: () => committed,
    dispatch: (operation: Operation): string | null => {
      const result = applyOperation(pending, operation);
      if (!result.ok) return result.reason;
      pending = result.lattice;
      return null;
    },
    /** What React does at the end of a tick. */
    commit: () => { committed = pending; },
    /** What opening somebody else's shipped arrangement does: a different document entirely. */
    replace: (next: Lattice) => { pending = next; committed = next; },
  };
}

const field = (id: string, name: string): Lattice => ({
  ...emptyLattice(id, name),
  root: { kind: 'field', id: `f-${id}`, placements: [] },
});

const card = (id: string): Operation => ({
  kind: 'place-molecule',
  cell: 'f-desk',
  molecule: { id: `m-${id}`, title: id, atoms: [{ id: `a-${id}`, atom: 'lambda.clock', props: {} }] },
  at: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
});

const titles = (lattice: Lattice): string[] =>
  lattice.root.kind === 'field' ? lattice.root.placements.map((one) => one.molecule?.title ?? '') : [];

test('a change is visible before the store has committed it', () => {
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  harness.as({ kind: 'person' }).apply(card('one'));
  assert.deepEqual(titles(harness.document()), ['one'], 'read back immediately');
  live.commit();
  assert.deepEqual(titles(harness.document()), ['one'], 'and still after the commit');
});

test('several changes before one commit all read back', () => {
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  const person = harness.as({ kind: 'person' });
  person.apply(card('one'));
  person.apply(card('two'));
  assert.deepEqual(titles(harness.document()), ['one', 'two']);
  live.commit();
  assert.deepEqual(titles(harness.document()), ['one', 'two']);
});

test('opening another arrangement is not reported as the one you left', () => {
  /*
    The bug. The prediction was released when the stored revision caught up with the predicted
    one, which compares two counts that only mean anything within a single document. Open a
    package's shipped view and the store holds a fresh document whose revision starts near zero,
    lower for ever than the prediction's -- so the stale copy was never released and the harness
    went on describing an arrangement the person had already left.
  */
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  const person = harness.as({ kind: 'person' });
  for (const name of ['one', 'two', 'three']) person.apply(card(name));

  /*
    Committed and then replaced, with nothing read in between -- which is the ordinary case, not
    a contrived one. The release used to happen inside the read, so a surface that was committed
    and then left before anybody looked at it carried its prediction across the gap. In the app
    that is one click: the thing that commits is React, and the thing that replaces is the
    launcher's open button.
  */
  live.commit();
  live.replace(field('vitals', 'Vitals'));
  assert.equal(harness.document().name, 'Vitals', 'the surface that is actually there');
  assert.deepEqual(titles(harness.document()), [], 'and not the cards of the one left behind');
});

test('a refused change leaves the prediction alone', () => {
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  const person = harness.as({ kind: 'person' });
  person.apply(card('one'));
  person.apply({ kind: 'place-molecule', cell: 'nowhere', molecule: { id: 'm-x', atoms: [] } });
  assert.deepEqual(titles(harness.document()), ['one'], 'the good change survives the bad one');
});

test('an unattended agent asking to seize the surface is turned down, not silenced', () => {
  /*
    The seam, not the rule. `createPolicy` refusing an `interrupt` is tested where policies are;
    this is about whether the refusal is on the path an agent actually takes. It was not at first:
    `notice` sat on the harness ungoverned, `as(actor)` bound only `apply`, and `BoundHarness` did
    not mention notices at all -- so the governed route existed and nothing could find it.
  */
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  harness.clearNotice('scan');

  harness.as({ kind: 'agent', id: 'watcher', attended: false }).notice({
    key: 'scan', level: 'alert', message: 'found something', escalate: 'recall',
  });
  const raised = harness.notices().find((one) => one.key === 'scan');
  assert.equal(raised?.escalate, 'flash', 'the part that would have moved the view is dropped');
  assert.equal(raised?.message, 'found something', 'and the news itself still arrives');
  assert.equal(raised?.level, 'alert', 'at the level it was raised at');

  const asked = harness.ledger().filter((entry) => entry.request.operation === 'attention.recall');
  assert.equal(asked.length, 1, 'and the ledger records that it asked');
  assert.equal(asked[0]?.verdict.allowed, false);
  harness.clearNotice('scan');
});

test('an attended agent gets the interruption it asked for', () => {
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  harness.clearNotice('build');
  harness.as({ kind: 'agent', id: 'watcher', attended: true }).notice({
    key: 'build', level: 'alert', message: 'the build broke', escalate: 'recall',
  });
  assert.equal(harness.notices().find((one) => one.key === 'build')?.escalate, 'recall');
  harness.clearNotice('build');
});

test('a quiet notice from an agent is not put to the policy at all', () => {
  /*
    Most notices are quiet, and a permission check on every one of them would fill the ledger with
    decisions nobody needs to read -- which is how a ledger stops being read.
  */
  const live = store(field('desk', 'Desk'));
  const harness = createHarness(live.read, live.dispatch);
  harness.clearNotice('progress');
  const before = harness.ledger().length;
  harness.as({ kind: 'agent', id: 'watcher', attended: false }).notice({
    key: 'progress', level: 'notice', message: 'halfway',
  });
  assert.equal(harness.ledger().length, before);
  assert.equal(harness.notices().find((one) => one.key === 'progress')?.message, 'halfway');
  harness.clearNotice('progress');
});

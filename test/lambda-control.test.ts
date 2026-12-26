import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createPolicy } from '../lambda/core/policy';
import { CONSEQUENCE, control, inspect } from '../lambda/core/control';
import { antimatterLattice, defaultLattice, deskLattice } from '../lambda/core/presets';
import { atomSpec } from '../lambda/ui/registry';
import { registerNativeAtoms } from '../lambda/ui/atoms';
import { applyOperation } from '../lambda/core/operations';
import type { Lattice } from '../lambda/core/lattice';

const PERSON = { kind: 'person' } as const;
const WATCHED = { kind: 'agent', id: 'atoma', attended: true } as const;
const ALONE = { kind: 'agent', id: 'atoma', attended: false } as const;

function surface(start: Lattice = defaultLattice()) {
  let current = start;
  const policy = createPolicy();
  return {
    policy,
    get lattice() { return current; },
    control: control(() => current, (next) => { current = next; }, policy),
  };
}

const card = (id: string) => ({
  kind: 'place-molecule' as const,
  cell: 'page',
  molecule: { id, atoms: [{ id: `${id}-a`, atom: 'lambda.clock', props: {} }] },
});

test('a person may rearrange the surface', () => {
  const { control: driver, lattice } = surface();
  const result = driver.apply(card('m1'), PERSON);
  assert.equal(result.ok, true);
  assert.notEqual(lattice.revision, result.ok && result.lattice.revision);
});

test('an agent somebody is watching has the same reach as the person', () => {
  const { control: driver } = surface();
  assert.equal(driver.apply(card('m1'), WATCHED).ok, true);
});

test('an unattended agent may still arrange, because that is visible and reversible', () => {
  const { control: driver } = surface();
  const result = driver.apply(card('m1'), ALONE);
  assert.equal(result.ok, true);
});

test('an unattended agent may not set props, which can carry a program', () => {
  const { control: driver } = surface();
  driver.apply(card('m1'), PERSON);
  const result = driver.apply(
    { kind: 'set-atom-props', atom: 'm1-a', props: { source: 'anything' } },
    ALONE,
  );
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, 'refused');
  assert.match(result.ok === false && 'verdict' in result ? result.verdict.because : '', /no one is watching/);
});

test('a refusal says what would make it allowed', () => {
  const { control: driver } = surface();
  const result = driver.apply({ kind: 'set-atom-props', atom: 'x', props: {} }, ALONE);
  assert.equal(result.ok, false);
  const remedy = result.ok === false && 'verdict' in result ? result.verdict.remedy : undefined;
  assert.match(remedy ?? '', /grant|present/);
});

test('a person can grant an unattended agent more, and take it back', () => {
  const { control: driver, policy } = surface();
  driver.apply(card('m1'), PERSON);
  policy.grant('lattice.set-atom-props', PERSON);
  assert.equal(driver.apply({ kind: 'set-atom-props', atom: 'm1-a', props: { zone: 'UTC' } }, ALONE).ok, true);
  policy.revoke('lattice.set-atom-props');
  assert.equal(driver.apply({ kind: 'set-atom-props', atom: 'm1-a', props: { zone: 'UTC' } }, ALONE).ok, false);
});

test('permission is asked before validity, so a refusal leaks no ids', () => {
  const { control: driver } = surface();
  const result = driver.apply({ kind: 'set-atom-props', atom: 'does-not-exist', props: {} }, ALONE);
  // Refused, not "invalid": an actor who may not do this is never told whether the id was real.
  assert.equal(result.ok === false && result.reason, 'refused');
});

test('an operation that is allowed but impossible is invalid, not refused', () => {
  const { control: driver } = surface();
  const result = driver.apply({ kind: 'set-atom-props', atom: 'does-not-exist', props: {} }, PERSON);
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, 'invalid');
});

test('the ledger records what was allowed, not only what was refused', () => {
  const { control: driver, policy } = surface();
  driver.apply(card('m1'), PERSON);
  driver.apply({ kind: 'set-atom-props', atom: 'm1-a', props: {} }, ALONE);
  const ledger = policy.ledger();
  assert.equal(ledger.length, 2);
  assert.equal(ledger[0].verdict.allowed, true);
  assert.equal(ledger[1].verdict.allowed, false);
  // Every entry explains itself, including the ones that were allowed.
  for (const entry of ledger) assert.ok(entry.verdict.because.length > 0);
});

test("a person's own actions are recorded too, so the account is complete", () => {
  const { control: driver, policy } = surface();
  driver.apply(card('m1'), PERSON);
  assert.equal(policy.ledger()[0].request.actor.kind, 'person');
});

test('inspection reports what is on the surface, including where each atom sits', () => {
  const found = inspect(antimatterLattice());
  assert.equal(found.atoms.length, 3);
  const transcript = found.atoms.find((one) => one.atom === 'lambda.chat.transcript');
  assert.ok(transcript);
  assert.equal(transcript?.molecule, 'm-transcript');
  assert.ok(found.cells.some((cell) => cell.kind === 'split'));
});

test('the shipped view is a desktop with one card on it, full screen', () => {
  /*
    The shape of the whole thing, asserted rather than assumed. The surface is a desktop; the
    application is a card; the familiar view is that card staged. If this ever reads as a split
    at the root again, the desktop has stopped being the substrate and become one of the modes.
  */
  const lattice = antimatterLattice();
  assert.equal(lattice.root.kind, 'field', 'the desktop is the root');
  assert.deepEqual(lattice.stage, { molecules: ['m-antimatter'], mode: 'single' });

  const found = inspect(lattice);
  // All three pieces are inside the one card, which is why full screen carries them along.
  for (const atom of found.atoms) assert.ok(['m-conversations', 'm-transcript', 'm-composer'].includes(atom.molecule));
});

test('leaving full screen leaves a card on the desktop, atoms and all', () => {
  const lattice = antimatterLattice();
  const left = applyOperation(lattice, { kind: 'unstage-molecule', molecule: null });
  assert.ok(left.ok);
  if (!left.ok) return;
  assert.equal(left.lattice.stage ?? null, null);
  // Nothing was taken apart: the same three atoms are still on the surface, in the same card.
  assert.equal(inspect(left.lattice).atoms.length, 3);
  const root = left.lattice.root;
  assert.equal(root.kind, 'field');
  if (root.kind !== 'field') return;
  assert.equal(root.placements.length, 1, 'one card, not three loose ones');
  assert.ok(root.placements[0].molecule.layout, 'and it is still the card that holds the region');
});

test('inspection of a blank page reports nothing rather than failing', () => {
  const found = inspect(defaultLattice());
  assert.deepEqual(found.atoms, []);
  assert.deepEqual(found.molecules, []);
  assert.equal(found.cells.length, 1);
});

test('the ledger is bounded, so driving the surface cannot exhaust it', () => {
  const policy = createPolicy(() => 0, 10);
  for (let index = 0; index < 50; index += 1) {
    policy.decide({ operation: 'lattice.rename', consequence: 'arrangement', actor: PERSON });
  }
  assert.equal(policy.ledger().length, 10);
});

test('the free desktop reading is the same pieces, placed differently', () => {
  /*
    The claim LAM-0009 makes, asserted. If taking the application apart ever needs code the
    shipped arrangement does not, the pieces were never pieces.
  */
  const shipped = inspect(antimatterLattice()).atoms.map((one) => one.atom).sort();
  const desk = inspect(deskLattice()).atoms.map((one) => one.atom);
  for (const atom of shipped) {
    assert.ok(desk.includes(atom), `${atom} should still be on the desk`);
  }
  assert.equal(deskLattice().root.kind, 'field');
  assert.equal(deskLattice().stage ?? null, null, 'nothing is full screen: that is the point');
});

test('no card in the free desktop opens below its own minimum', () => {
  /*
    A shipped arrangement that opens cramped teaches the wrong lesson about what the desktop can
    do -- the atom draws its own name instead of itself, and it reads as broken rather than
    small. Checked at 1200x800, the smallest window the surface is expected to run at.
  */
  const WINDOW = { width: 1200, height: 800 };
  // Without this the registry is empty, every spec is undefined, and the loop below checks
  // nothing while reporting success -- a test that passes because it did not run.
  registerNativeAtoms();
  let checked = 0;
  const root = deskLattice().root;
  assert.equal(root.kind, 'field');
  if (root.kind !== 'field') return;
  for (const placement of root.placements) {
    const atom = placement.molecule.atoms?.[0];
    assert.ok(atom);
    const spec = atomSpec(atom!.atom);
    const minimum = spec?.size.minPixels;
    if (!minimum) continue;
    const width = placement.width * WINDOW.width;
    const height = placement.height * WINDOW.height;
    assert.ok(width >= minimum.width, `${atom!.atom} gets ${Math.round(width)}px of ${minimum.width}`);
    assert.ok(height >= minimum.height, `${atom!.atom} gets ${Math.round(height)}px of ${minimum.height}`);
    checked += 1;
  }
  assert.equal(checked, root.placements.length, 'every card was actually measured');
});

test('an unattended agent may rearrange a surface but not seize it', () => {
  /*
    The distinction the sixth consequence exists to draw. Moving a card and pulling the view back
    to the desktop are both instantly visible and both trivially undone, so by the measure the
    other five use -- what it costs to put back -- they are the same act. They are not: one
    changes the arrangement, the other decides where a person is looking.
  */
  const policy = createPolicy();
  const agent = { kind: 'agent' as const, id: 'watcher', attended: false };
  assert.equal(policy.check({ operation: 'lattice.move-molecule', consequence: 'arrangement', actor: agent }).allowed, true);
  assert.equal(policy.check({ operation: 'attention.recall', consequence: 'interrupt', actor: agent }).allowed, false);
  assert.equal(policy.check({ operation: 'attention.stage', consequence: 'interrupt', actor: agent }).allowed, false);
});

test('an attended agent may interrupt, because somebody is there to be interrupted', () => {
  const policy = createPolicy();
  const agent = { kind: 'agent' as const, id: 'watcher', attended: true };
  assert.equal(policy.check({ operation: 'attention.recall', consequence: 'interrupt', actor: agent }).allowed, true);
});

test('a person can grant an unattended agent the right to interrupt', () => {
  /*
    The pressure valve, and the reason this is a refusal rather than a prohibition. An agent
    watching something that genuinely cannot wait is exactly what somebody would grant this to,
    knowing what it means.
  */
  const policy = createPolicy();
  const agent = { kind: 'agent' as const, id: 'watcher', attended: false };
  policy.grant('attention.recall', { kind: 'person' });
  assert.equal(policy.check({ operation: 'attention.recall', consequence: 'interrupt', actor: agent }).allowed, true);
  assert.equal(
    policy.check({ operation: 'attention.stage', consequence: 'interrupt', actor: agent }).allowed, false,
    'a grant is for the thing granted, not for interrupting in general',
  );
});

test('restoring a stage is an arrangement, so a recall can always be undone', () => {
  /*
    Deliberate and worth a test: were the restore classified any heavier than the pull, an
    unattended agent granted the right to interrupt could pull somebody to their desktop and then
    be refused the return, which is a worse place to leave them than where they started.
  */
  assert.equal(CONSEQUENCE['restore-stage'], 'arrangement');
  assert.equal(CONSEQUENCE['unstage-molecule'], 'arrangement');
});

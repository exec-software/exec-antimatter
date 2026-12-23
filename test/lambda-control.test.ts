import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createPolicy } from '../lambda/core/policy';
import { control, inspect } from '../lambda/core/control';
import { antimatterLattice, defaultLattice } from '../lambda/core/presets';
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
  assert.equal(found.stage, null);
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

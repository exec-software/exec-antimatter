import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_IMPULSE_BUDGET, type Impulse, type ImpulseConcern } from '../src/api/impulse';
import {
  MIN_DELIBERATION_GAP_MS,
  REST_COST,
  SALIENCE_FLOOR,
  decay,
  emptyDrives,
  feed,
  levelOf,
  salience,
  satiate,
  shouldDeliberate,
  tire,
} from '../src/main/impulse/drives';

const impulse = (over: Partial<Impulse> = {}): Impulse => ({
  id: 'i',
  kind: 'vitals',
  key: 'vitals.gpu.hot',
  summary: 'GPU is hot',
  weight: 0.8,
  at: 0,
  ...over,
});

const gate = (over: Partial<Parameters<typeof shouldDeliberate>[0]> = {}) => {
  const now = 10_000_000;
  const readings = feed(emptyDrives(now), [impulse()], now);
  return shouldDeliberate({
    readings,
    impulses: [impulse()],
    concerns: [],
    now,
    lastDeliberationAt: null,
    budget: DEFAULT_IMPULSE_BUDGET,
    spend: { deliberations: 0 },
    ...over,
  });
};

test('drives decay exponentially from their own timestamps', () => {
  const start = 1_000_000;
  const fed = feed(emptyDrives(start), [impulse({ weight: 1 })], start);
  assert.equal(levelOf(fed, 'vigilance'), 1);

  // vigilance sheds a quarter of itself per minute: 0.75 after one, and never quite zero.
  const later = decay(fed, start + 60_000);
  assert.ok(Math.abs(levelOf(later, 'vigilance') - 0.75) < 1e-9);

  const muchLater = decay(fed, start + 60 * 60_000);
  assert.ok(levelOf(muchLater, 'vigilance') > 0);
  assert.ok(levelOf(muchLater, 'vigilance') < 0.01);
});

test('feeding saturates, so many mild impulses cannot manufacture a crisis', () => {
  const now = 0;
  const mild = Array.from({ length: 10 }, (_, index) =>
    impulse({ key: `vitals.mild.n${index}`, weight: 0.2 })
  );
  const many = feed(emptyDrives(now), mild, now);
  const one = feed(emptyDrives(now), [impulse({ weight: 0.9 })], now);

  assert.ok(levelOf(many, 'vigilance') < 1, 'saturating, not additive');
  assert.ok(levelOf(one, 'vigilance') > levelOf(many, 'vigilance') * 0.9);
});

test('each impulse kind feeds exactly one drive', () => {
  const now = 0;
  const fed = feed(emptyDrives(now), [impulse({ kind: 'clock', key: 'clock.silence.day', weight: 0.9 })], now);
  assert.ok(levelOf(fed, 'company') > 0.8);
  assert.equal(levelOf(fed, 'vigilance'), 0);
  assert.equal(levelOf(fed, 'curiosity'), 0);
});

test('salience is the loudest drive less rest, and rest alone can silence the loop', () => {
  const now = 0;
  const fed = feed(emptyDrives(now), [impulse({ weight: 0.9 })], now);
  const awake = salience(fed);
  assert.equal(awake.driver, 'vigilance');
  assert.ok(awake.value > SALIENCE_FLOOR);

  const tired = tire(fed, 1, now);
  assert.equal(salience(tired).value, 0, 'a fully rested-out loop has no salience at all');
});

test('a drive below its own threshold cannot carry a tick', () => {
  const now = 0;
  // company's threshold is 0.6: half-lonely is not a reason to interrupt anyone.
  const fed = feed(emptyDrives(now), [impulse({ kind: 'clock', key: 'clock.silence.hours', weight: 0.5 })], now);
  assert.equal(salience(fed).driver, null);
  assert.equal(gate({ readings: fed, impulses: [impulse({ kind: 'clock', key: 'clock.silence.hours', weight: 0.5 })] }).deliberate, false);
});

test('the gate refuses before inference for every reason it has, in cost order', () => {
  assert.match(gate({ budget: { ...DEFAULT_IMPULSE_BUDGET, deliberationsPerHour: 0 } }).reason, /budget is zero/i);

  assert.match(
    gate({ spend: { deliberations: DEFAULT_IMPULSE_BUDGET.deliberationsPerHour } }).reason,
    /budget spent/i
  );

  const now = 10_000_000;
  assert.match(gate({ lastDeliberationAt: now - 1_000 }).reason, /too soon/i);
  assert.equal(gate({ lastDeliberationAt: now - MIN_DELIBERATION_GAP_MS - 1 }).deliberate, true);

  // The common case on an idle machine, and the reason the feature is affordable at all.
  assert.match(gate({ impulses: [] }).reason, /nothing on the bus/i);
});

test('budget is checked before the period floor, so a spent hour reports the real reason', () => {
  const now = 10_000_000;
  const verdict = gate({
    spend: { deliberations: DEFAULT_IMPULSE_BUDGET.deliberationsPerHour },
    lastDeliberationAt: now - 1_000,
  });
  assert.match(verdict.reason, /budget spent/i);
});

test('tiredness is reported as the reason when it is what stopped the tick', () => {
  const now = 10_000_000;
  const readings = tire(feed(emptyDrives(now), [impulse({ weight: 0.8 })], now), 0.6, now);
  const verdict = gate({ readings });
  assert.equal(verdict.deliberate, false);
  assert.match(verdict.reason, /resting after recent work/i);
});

test('a bus of nothing but thrice-visited concerns is not worth a thought', () => {
  const concerns: ImpulseConcern[] = [
    {
      id: 'c1',
      text: 'GPU is hot',
      weight: 0.5,
      createdAt: 0,
      updatedAt: 0,
      visits: 3,
      origin: 'vitals',
    },
  ];
  const stale = gate({ concerns });
  assert.equal(stale.deliberate, false);
  assert.match(stale.reason, /already a visited concern/i);

  // One unfamiliar impulse alongside it is enough to make the tick worth paying for.
  const now = 10_000_000;
  const impulses = [impulse(), impulse({ key: 'vitals.disk.root', summary: '/ is 95% full' })];
  const fresh = gate({ concerns, impulses, readings: feed(emptyDrives(now), impulses, now) });
  assert.equal(fresh.deliberate, true);
});

test('satiation calms only the drives a verdict answered', () => {
  const now = 0;
  const fed = feed(emptyDrives(now), [impulse({ weight: 1 }), impulse({ kind: 'task', key: 'task.failed.x', weight: 1 })], now);
  const after = satiate(fed, ['vigilance'], now);

  assert.ok(levelOf(after, 'vigilance') < 0.35, 'vigilance satiates by 0.7 of its level');
  assert.equal(levelOf(after, 'diligence'), 1, 'the unfinished work is still unfinished');
});

test('spending raises rest, which is what makes the next tick less likely', () => {
  const now = 0;
  const rested = emptyDrives(now);
  const afterThinking = tire(rested, REST_COST.deliberation, now);
  const afterSpeaking = tire(afterThinking, REST_COST.speech, now);

  assert.equal(levelOf(afterThinking, 'rest'), REST_COST.deliberation);
  assert.ok(levelOf(afterSpeaking, 'rest') > levelOf(afterThinking, 'rest'));
  assert.ok(levelOf(tire(rested, 5, now), 'rest') <= 1, 'rest is clamped');
});

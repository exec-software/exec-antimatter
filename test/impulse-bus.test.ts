import assert from 'node:assert/strict';
import test from 'node:test';
import { IMPULSE_QUEUE_LIMIT } from '../src/api/impulse';
import { MAX_CONSIDERATIONS, MAX_ESCALATION, ImpulseBus, REFRACTORY_MS, normalizeInput } from '../src/main/impulse/bus';

const vitals = (key: string, weight = 0.5) => ({
  kind: 'vitals' as const,
  key,
  summary: `about ${key}`,
  weight,
});

test('the same key is one impulse arriving twice, keeping the louder reading', () => {
  const bus = new ImpulseBus();
  assert.equal(bus.publish({ ...vitals('vitals.gpu.hot', 0.4), summary: 'GPU at 81C' }, 1_000), true);
  assert.equal(bus.publish({ ...vitals('vitals.gpu.hot', 0.9), summary: 'GPU at 94C' }, 2_000), true);

  const pending = bus.pending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].weight, 0.9);
  assert.equal(pending[0].summary, 'GPU at 94C');
  assert.equal(pending[0].at, 2_000);

  // A quieter restatement must not talk a condition back down.
  bus.publish({ ...vitals('vitals.gpu.hot', 0.2), summary: 'GPU at 82C' }, 3_000);
  assert.equal(bus.pending()[0].weight, 0.9);
});

test('a consumed key is deaf for its kind period, then audible again', () => {
  const bus = new ImpulseBus();
  bus.publish(vitals('vitals.gpu.hot'), 0);
  bus.consume(['vitals.gpu.hot'], 0);

  assert.equal(bus.size(), 0);
  assert.equal(bus.silencedUntil('vitals.gpu.hot', 0), REFRACTORY_MS.vitals);
  assert.equal(bus.publish(vitals('vitals.gpu.hot'), 60_000), false, 'still deaf one minute later');
  assert.equal(bus.size(), 0);

  const after = REFRACTORY_MS.vitals + 1;
  assert.equal(bus.publish(vitals('vitals.gpu.hot'), after), true);
  assert.equal(bus.size(), 1);
  assert.equal(bus.silencedUntil('vitals.gpu.hot', after), null, 'audible again');
});

test('a key consumed while absent from the queue is still silenced', () => {
  const bus = new ImpulseBus();
  // A deliberation naming an impulse that has already left the queue has still made a real
  // decision about it, and the refractory period is the part of that worth keeping.
  bus.consume(['task.failed.gone'], 5_000);
  assert.equal(bus.silencedUntil('task.failed.gone', 5_000), 5_000 + REFRACTORY_MS.external);
});

test('a full bus drops the quietest impulse, not the newest', () => {
  const bus = new ImpulseBus();
  for (let index = 0; index < IMPULSE_QUEUE_LIMIT; index++) {
    bus.publish(vitals(`vitals.filler.n${index}`, 0.5), 1_000);
  }
  assert.equal(bus.size(), IMPULSE_QUEUE_LIMIT);

  assert.equal(bus.publish(vitals('vitals.urgent.one', 0.99), 2_000), true);
  assert.equal(bus.size(), IMPULSE_QUEUE_LIMIT);
  assert.equal(bus.overflowed(), 1);
  assert.ok(
    bus.pending().some((impulse) => impulse.key === 'vitals.urgent.one'),
    'the loud newcomer stayed'
  );

  // A newcomer quieter than everything queued is itself the one that goes: a full bus should not
  // be displaceable by something less important than all of its contents.
  assert.equal(bus.publish(vitals('vitals.trivial.one', 0.01), 3_000), false);
  assert.ok(!bus.pending().some((impulse) => impulse.key === 'vitals.trivial.one'));
});

test('pending is loudest first, then oldest', () => {
  const bus = new ImpulseBus();
  bus.publish(vitals('vitals.a.one', 0.3), 1_000);
  bus.publish(vitals('vitals.b.one', 0.9), 2_000);
  bus.publish(vitals('vitals.c.one', 0.3), 500);

  assert.deepEqual(
    bus.pending().map((impulse) => impulse.key),
    ['vitals.b.one', 'vitals.c.one', 'vitals.a.one']
  );
});

test('clearing forgets the queue and the silences, so a restart senses the world afresh', () => {
  const bus = new ImpulseBus();
  bus.publish(vitals('vitals.gpu.hot'), 0);
  bus.consume(['vitals.gpu.hot'], 0);
  bus.publish(vitals('vitals.memory.pressure'), 0);

  bus.clear();
  assert.equal(bus.size(), 0);
  assert.equal(bus.silencedUntil('vitals.gpu.hot'), null);
  assert.equal(bus.publish(vitals('vitals.gpu.hot'), 1_000), true);
});

test('a malformed impulse throws rather than landing silently', () => {
  const bus = new ImpulseBus();
  assert.throws(() => bus.publish({ ...vitals('nodots'), key: 'nodots' }), /dotted identifier/i);
  assert.throws(() => bus.publish({ ...vitals('vitals.ok.one'), summary: '   ' }), /one-line summary/i);
  assert.throws(
    () => bus.publish({ ...vitals('vitals.ok.one'), kind: 'telepathy' as never }),
    /Unknown impulse kind/i
  );
  assert.equal(bus.size(), 0);
});

test('normalizing clamps the weight, defaults the time, and keeps only scalar detail', () => {
  const impulse = normalizeInput(
    {
      kind: 'external',
      key: 'external.build.finished',
      summary: '  the build finished  ',
      weight: 4,
      detail: { ok: true, count: 3, name: 'build', nested: { no: 1 } as never, missing: null },
    },
    7_000
  );

  assert.equal(impulse.weight, 1);
  assert.equal(impulse.at, 7_000);
  assert.equal(impulse.summary, 'the build finished');
  assert.deepEqual(impulse.detail, { ok: true, count: 3, name: 'build', missing: null });
});

test('a silence doubles each time the same condition comes back unsettled', () => {
  const base = REFRACTORY_MS.vitals;
  const bus = new ImpulseBus();
  let now = 0;

  for (let round = 1; round <= MAX_ESCALATION + 2; round++) {
    assert.equal(bus.publish(vitals('vitals.gpu.hot'), now), true, `round ${round} was heard`);
    bus.consume(['vitals.gpu.hot'], now);

    const expected = Math.min(MAX_ESCALATION, round);
    assert.equal(bus.escalation('vitals.gpu.hot'), expected, `round ${round} escalation`);
    const period = base * Math.pow(2, expected - 1);
    assert.equal(bus.silencedUntil('vitals.gpu.hot', now), now + period);

    // The producer keeps saying it, and keeps being refused until the period lapses.
    assert.equal(bus.publish(vitals('vitals.gpu.hot'), now + period - 1), false);
    now += period;
  }

  // Capped, so the loop never goes permanently deaf to a kind of signal.
  assert.equal(bus.escalation('vitals.gpu.hot'), MAX_ESCALATION);
});

test('a condition that genuinely clears is news again rather than the same old thing', () => {
  const base = REFRACTORY_MS.vitals;
  const bus = new ImpulseBus();
  bus.publish(vitals('vitals.gpu.hot'), 0);
  bus.consume(['vitals.gpu.hot'], 0);
  assert.equal(bus.escalation('vitals.gpu.hot'), 1);

  // Nothing re-published it for one further period: the machine cooled down, and the bus forgets
  // that it was ever bored of this.
  const later = base * 2 + 1;
  bus.sweep(later);
  assert.equal(bus.escalation('vitals.gpu.hot'), 0);
  bus.publish(vitals('vitals.gpu.hot'), later);
  bus.consume(['vitals.gpu.hot'], later);
  assert.equal(bus.escalation('vitals.gpu.hot'), 1, 'back to a first silence, not a fifth');
});

test('an impulse considered twice without being settled is silenced by the bus itself', () => {
  const bus = new ImpulseBus();
  bus.publish(vitals('vitals.gpu.hot'), 0);

  for (let look = 1; look < MAX_CONSIDERATIONS; look++) {
    bus.consider(['vitals.gpu.hot'], look * 1_000);
    assert.equal(bus.size(), 1, 'still on the bus after one look');
    assert.equal(bus.considerations('vitals.gpu.hot'), look);
  }

  bus.consider(['vitals.gpu.hot'], MAX_CONSIDERATIONS * 1_000);
  assert.equal(bus.size(), 0, 'the bus took the decision the model would not');
  assert.ok((bus.silencedUntil('vitals.gpu.hot', MAX_CONSIDERATIONS * 1_000) ?? 0) > 0);
});

test('considering a key that is not queued does nothing', () => {
  const bus = new ImpulseBus();
  bus.consider(['vitals.nothing.here'], 1_000);
  assert.equal(bus.considerations('vitals.nothing.here'), 0);
  assert.equal(bus.silencedUntil('vitals.nothing.here', 1_000), null);
});

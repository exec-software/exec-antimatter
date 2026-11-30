import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL, explain, fromSpec, toSpec, type FormState } from '../renderer/src/plugins/agents/scheduleForm';

const form = (patch: Partial<FormState>): FormState => ({ ...INITIAL, ...patch });

test('the interval mode builds minutes from its unit', () => {
  assert.deepEqual(toSpec(form({ count: '30', unit: 'minutes' })), {
    spec: { kind: 'interval', minutes: 30, anchor: 'completion' },
  });
  assert.deepEqual(toSpec(form({ count: '2', unit: 'hours' })), {
    spec: { kind: 'interval', minutes: 120, anchor: 'completion' },
  });
  assert.deepEqual(toSpec(form({ count: '1', unit: 'days', onTheClock: true })), {
    spec: { kind: 'interval', minutes: 1440, anchor: 'clock' },
  });
});

test('the daily and weekly presets compile to cron, so there is one evaluator', () => {
  assert.deepEqual(toSpec(form({ mode: 'daily', time: '09:00' })), {
    spec: { kind: 'cron', expression: '0 9 * * *' },
  });
  assert.deepEqual(toSpec(form({ mode: 'weekly', time: '18:30', weekday: 5 })), {
    spec: { kind: 'cron', expression: '30 18 * * 5' },
  });
});

test('a one-off keeps the moment chosen', () => {
  const at = new Date('2026-12-24T07:30').getTime();
  assert.deepEqual(toSpec(form({ mode: 'once', at: '2026-12-24T07:30' })), { spec: { kind: 'once', at } });
});

test('bad input is refused with what to do about it, not silently coerced', () => {
  assert.deepEqual(toSpec(form({ count: '0' })), { error: 'Give a whole number of minutes.' });
  assert.deepEqual(toSpec(form({ count: '' })), { error: 'Give a whole number of minutes.' });
  assert.deepEqual(toSpec(form({ count: '1.5' })), { error: 'Give a whole number of minutes.' });
  assert.deepEqual(toSpec(form({ count: '2', unit: 'days' })).hasOwnProperty('spec'), true);
  assert.deepEqual(toSpec(form({ count: '400', unit: 'days' })), { error: 'The longest interval is a year.' });
  assert.deepEqual(toSpec(form({ mode: 'daily', time: '25:00' })), { error: 'Give a time between 00:00 and 23:59.' });
  assert.deepEqual(toSpec(form({ mode: 'daily', time: 'nine' })), { error: 'Give a time as HH:MM.' });
  assert.deepEqual(toSpec(form({ mode: 'cron', cron: '0 9 * *' })), {
    error: 'A cron expression has five fields: minute hour day-of-month month day-of-week.',
  });
  assert.deepEqual(toSpec(form({ mode: 'once', at: '' })), { error: 'Choose when it should run.' });
});

test('the explanation distinguishes the two interval anchors, which the form cannot show', () => {
  const drifts = explain(form({ count: '30', onTheClock: false }));
  const fixed = explain(form({ count: '30', onTheClock: true }));
  assert.match(drifts, /never overlap/);
  assert.match(drifts, /drifts later/);
  assert.match(fixed, /time of day stays put/);
  assert.notEqual(drifts, fixed);
});

test('an invalid form explains itself rather than describing a schedule it cannot build', () => {
  assert.equal(explain(form({ count: '0' })), 'Give a whole number of minutes.');
});

test('editing a task starts from the shape it was created with', () => {
  assert.deepEqual(fromSpec({ kind: 'interval', minutes: 120, anchor: 'clock' }), {
    ...INITIAL,
    mode: 'interval',
    count: '2',
    unit: 'hours',
    onTheClock: true,
  });
  // A preset-built cron comes back as its preset, not as a crontab line nobody typed.
  assert.deepEqual(fromSpec({ kind: 'cron', expression: '0 9 * * *' }), { ...INITIAL, mode: 'daily', time: '09:00' });
  assert.deepEqual(fromSpec({ kind: 'cron', expression: '30 18 * * 5' }), {
    ...INITIAL,
    mode: 'weekly',
    time: '18:30',
    weekday: 5,
  });
  // A real one stays a cron expression.
  assert.deepEqual(fromSpec({ kind: 'cron', expression: '0 */4 * * *' }), { ...INITIAL, mode: 'cron', cron: '0 */4 * * *' });
  assert.deepEqual(fromSpec(null), INITIAL);
});

test('a form round-trips through its spec', () => {
  for (const start of [
    form({ mode: 'interval', count: '45', unit: 'minutes' }),
    form({ mode: 'interval', count: '6', unit: 'hours', onTheClock: true }),
    form({ mode: 'daily', time: '07:05' }),
    form({ mode: 'weekly', time: '23:59', weekday: 0 }),
    form({ mode: 'cron', cron: '15 2 1 * *' }),
  ]) {
    const result = toSpec(start);
    assert.ok('spec' in result, `${start.mode} should build a spec`);
    assert.deepEqual(toSpec(fromSpec(result.spec)), result);
  }
});

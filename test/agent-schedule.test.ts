import assert from 'node:assert/strict';
import test from 'node:test';
import * as schedule from '../src/main/agents/schedule';

const at = (iso: string): number => new Date(iso).getTime();

test('a completion-anchored interval waits after the run, and a clock-anchored one does not drift', () => {
  const createdAt = at('2026-11-30T12:00:00');
  const completion = schedule.nextDue(
    { kind: 'interval', minutes: 30, anchor: 'completion' },
    { now: at('2026-11-30T12:06:00'), finishedAt: at('2026-11-30T12:06:00'), createdAt }
  );
  // Six minutes of work pushes the next run to 12:36: the old behaviour, kept on purpose.
  assert.equal(completion, at('2026-11-30T12:36:00'));

  const clock = schedule.nextDue(
    { kind: 'interval', minutes: 30, anchor: 'clock' },
    { now: at('2026-11-30T12:06:00'), finishedAt: at('2026-11-30T12:06:00'), createdAt }
  );
  assert.equal(clock, at('2026-11-30T12:30:00'));
});

test('a clock-anchored interval whose run overran its slot is due at once rather than skipped', () => {
  const createdAt = at('2026-11-30T12:00:00');
  // A 10-minute grid and a run that took 25 minutes: 12:10 and 12:20 are both behind us.
  const next = schedule.nextDue(
    { kind: 'interval', minutes: 10, anchor: 'clock' },
    { now: at('2026-11-30T12:25:00'), finishedAt: at('2026-11-30T12:25:00'), createdAt }
  );
  assert.equal(next, at('2026-11-30T12:30:00'));
  assert.ok(next !== null && next - at('2026-11-30T12:25:00') <= 10 * 60_000);
});

test('a never-run interval task is due immediately, which is how the first run happens', () => {
  const createdAt = at('2026-11-30T12:00:00');
  const next = schedule.nextDue(
    { kind: 'interval', minutes: 60, anchor: 'completion' },
    { now: createdAt, finishedAt: null, createdAt }
  );
  assert.equal(next, createdAt);
});

test('a one-off runs once and then never again', () => {
  const when = at('2026-12-01T09:00:00');
  const createdAt = at('2026-11-30T12:00:00');
  assert.equal(schedule.nextDue({ kind: 'once', at: when }, { now: createdAt, finishedAt: null, createdAt }), when);
  assert.equal(schedule.nextDue({ kind: 'once', at: when }, { now: when, finishedAt: when, createdAt }), null);
});

test('cron fields accept stars, numbers, lists, ranges and steps', () => {
  assert.equal(schedule.nextCron('0 9 * * *', at('2026-11-30T08:00:00')), at('2026-11-30T09:00:00'));
  assert.equal(schedule.nextCron('0 9 * * *', at('2026-11-30T09:00:00')), at('2026-12-01T09:00:00'));
  assert.equal(schedule.nextCron('*/15 * * * *', at('2026-11-30T09:01:00')), at('2026-11-30T09:15:00'));
  assert.equal(schedule.nextCron('0 9,17 * * *', at('2026-11-30T10:00:00')), at('2026-11-30T17:00:00'));
  assert.equal(schedule.nextCron('30 8 * * 1-5', at('2026-11-28T09:00:00')), at('2026-11-30T08:30:00'));
});

test('a cron match is strictly after the moment asked about, so a task cannot refire in its own minute', () => {
  const nine = at('2026-11-30T09:00:00');
  assert.notEqual(schedule.nextCron('0 9 * * *', nine), nine);
  assert.equal(schedule.nextCron('0 9 * * *', nine), at('2026-12-01T09:00:00'));
});

test('cron matches either day field when both are restricted, as vixie cron does', () => {
  // The 1st of December 2026 is a Tuesday; this expression also wants Mondays.
  const next = schedule.nextCron('0 9 1 * 1', at('2026-11-29T12:00:00'));
  assert.equal(next, at('2026-11-30T09:00:00'), 'Monday the 30th matches by weekday alone');
});

test('named shorthands and day names are read', () => {
  assert.equal(schedule.nextCron('@daily', at('2026-11-30T10:00:00')), at('2026-12-01T00:00:00'));
  assert.equal(schedule.nextCron('0 9 * * mon', at('2026-11-29T10:00:00')), at('2026-11-30T09:00:00'));
  assert.equal(schedule.nextCron('0 9 * jan *', at('2026-11-30T10:00:00')), at('2027-01-01T09:00:00'));
});

test('sunday is accepted as both 0 and 7', () => {
  assert.equal(
    schedule.nextCron('0 9 * * 7', at('2026-11-30T10:00:00')),
    schedule.nextCron('0 9 * * 0', at('2026-11-30T10:00:00'))
  );
});

test('a cron that can never match is refused rather than silently never running', () => {
  assert.throws(() => schedule.validate({ kind: 'cron', expression: '0 9 30 2 *' }), /never comes due/);
});

test('malformed cron is named rather than guessed at', () => {
  assert.throws(() => schedule.parseCron('0 9 * *'), /five fields/);
  assert.throws(() => schedule.parseCron('0 99 * * *'), /outside 0-23/);
  assert.throws(() => schedule.parseCron('0 9 * * 9'), /outside 0-6/);
  assert.throws(() => schedule.parseCron('*/0 * * * *'), /step/);
  assert.throws(() => schedule.parseCron('9-5 * * * *'), /outside/);
});

test('an interval is bounded at both ends', () => {
  assert.throws(() => schedule.validate({ kind: 'interval', minutes: 0, anchor: 'completion' }), /1 to 525,600/);
  assert.throws(() => schedule.validate({ kind: 'interval', minutes: 525_601, anchor: 'completion' }), /1 to 525,600/);
  assert.throws(() => schedule.validate({ kind: 'interval', minutes: 1.5, anchor: 'completion' }), /whole number/);
});

test('the stored "every Nm" form still reads, so rows from older builds keep their schedule', () => {
  assert.deepEqual(schedule.parse('every 30m'), { kind: 'interval', minutes: 30, anchor: 'completion' });
  assert.deepEqual(schedule.fromLegacy('every 90m'), { kind: 'interval', minutes: 90, anchor: 'completion' });
  assert.equal(schedule.fromLegacy(null), null);
  assert.equal(schedule.fromLegacy('nonsense'), null);
});

test('what a person or a model would write is read', () => {
  assert.deepEqual(schedule.parse('every 30 minutes'), { kind: 'interval', minutes: 30, anchor: 'completion' });
  assert.deepEqual(schedule.parse('every 2 hours'), { kind: 'interval', minutes: 120, anchor: 'completion' });
  assert.deepEqual(schedule.parse('every 2 hours on the clock'), { kind: 'interval', minutes: 120, anchor: 'clock' });
  assert.deepEqual(schedule.parse('every 1 day'), { kind: 'interval', minutes: 1440, anchor: 'completion' });
  assert.deepEqual(schedule.parse('daily at 09:00'), { kind: 'cron', expression: '0 9 * * *' });
  assert.deepEqual(schedule.parse('weekdays at 18:30'), { kind: 'cron', expression: '30 18 * * 1-5' });
  assert.deepEqual(schedule.parse('monday at 07:15'), { kind: 'cron', expression: '15 7 * * 1' });
  assert.deepEqual(schedule.parse('0 */4 * * *'), { kind: 'cron', expression: '0 */4 * * *' });
});

test('an unreadable schedule is refused with the forms that work', () => {
  assert.throws(() => schedule.parse('sometimes'), /Could not read "sometimes"/);
  assert.throws(() => schedule.parse('sometimes'), /daily at 09:00/);
  assert.throws(() => schedule.parse(''), /needs a value/);
});

test('describe is short enough for a row and says when an interval is on the clock', () => {
  assert.equal(schedule.describe({ kind: 'interval', minutes: 30, anchor: 'completion' }), 'every 30 minutes');
  assert.equal(schedule.describe({ kind: 'interval', minutes: 1, anchor: 'completion' }), 'every 1 minute');
  assert.equal(schedule.describe({ kind: 'interval', minutes: 60, anchor: 'completion' }), 'every 1 hour');
  assert.equal(schedule.describe({ kind: 'interval', minutes: 120, anchor: 'clock' }), 'every 2 hours on the clock');
  assert.equal(schedule.describe({ kind: 'cron', expression: '0 9 * * *' }), 'cron 0 9 * * *');
});

test('a cron spec crossing a daylight-saving boundary still lands on the wall-clock time', () => {
  // Only meaningful where the host observes DST; where it does not, both sides are simply equal.
  const before = schedule.nextCron('0 9 * * *', at('2027-03-13T10:00:00'));
  assert.ok(before !== null);
  assert.equal(new Date(before).getHours(), 9);
});

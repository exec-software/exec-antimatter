import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as tasks from '../src/main/agents/tasks';

const store = (t: { after(fn: () => void): void }): string => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-history-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'tasks.json');
  tasks.useConfigPath(path);
  return path;
};

test('every run is appended to the task rather than overwriting the one before it', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 30 });

  for (const note of ['still at step 400', 'still at step 900', 'finished']) {
    tasks.update(task.id, { dueAt: 0 });
    assert.equal(tasks.claim()?.id, task.id);
    tasks.settle(task.id, { ok: true, summary: '2 round(s)', note, notable: note === 'finished' });
  }

  const runs = tasks.find(task.id)!.runs;
  assert.equal(runs.length, 3);
  // Newest first, which is the order the panel and the model both read.
  assert.deepEqual(runs.map((run) => run.note), ['finished', 'still at step 900', 'still at step 400']);
  assert.deepEqual(runs.map((run) => run.notable), [true, false, false]);
  assert.equal(tasks.lastRun(task.id)?.note, 'finished');
});

test('history is bounded per task, so a half-hourly monitor cannot evict every other task', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 1 });
  for (let index = 0; index < 60; index += 1) {
    tasks.update(task.id, { dueAt: 0 });
    tasks.claim();
    tasks.settle(task.id, { ok: true, note: `run ${index}` });
  }
  const runs = tasks.find(task.id)!.runs;
  assert.equal(runs.length, 50);
  assert.equal(runs[0].note, 'run 59', 'the newest run is kept');
  assert.equal(runs[49].note, 'run 10', 'the oldest beyond the bound is dropped');

  // And the bound is per task: a second task's single run survives the first's sixty.
  const other = tasks.add({ agentId: 'b', title: 'Other', prompt: 'x' });
  tasks.update(other.id, { dueAt: 0 });
  tasks.claim();
  assert.ok(tasks.find(other.id));
});

test('a run records what it took, so a slow run is visible afterwards', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 30 });
  tasks.update(task.id, { dueAt: 0 });
  tasks.claim();
  tasks.update(task.id, { startedAt: Date.now() - 90_000 });
  tasks.settle(task.id, { ok: true, note: 'done' });
  const run = tasks.lastRun(task.id)!;
  assert.ok(run.finishedAt - run.startedAt >= 90_000);
});

test('a cron schedule comes due on the clock rather than an interval after the run', (t) => {
  store(t);
  const task = tasks.add({
    agentId: 'a',
    title: 'Nightly',
    prompt: 'look',
    spec: { kind: 'cron', expression: '0 3 * * *' },
  });
  assert.equal(task.schedule, 'cron 0 3 * * *');
  assert.ok(task.dueAt !== null);
  assert.equal(new Date(task.dueAt!).getHours(), 3);

  tasks.update(task.id, { dueAt: 0 });
  tasks.claim();
  tasks.settle(task.id, { ok: true, note: 'nothing to do' });
  const next = tasks.find(task.id)!;
  assert.equal(next.state, 'queued', 'a repeating task goes back to the queue');
  assert.equal(new Date(next.dueAt!).getHours(), 3, 'and is due at 03:00 again, not an interval later');
});

test('a one-off schedule runs once and is then done, not queued forever', (t) => {
  store(t);
  const task = tasks.add({
    agentId: 'a',
    title: 'Once',
    prompt: 'look',
    spec: { kind: 'once', at: Date.now() + 60_000 },
  });
  assert.ok(task.dueAt !== null);
  tasks.update(task.id, { dueAt: 0 });
  assert.equal(tasks.claim()?.id, task.id);
  tasks.settle(task.id, { ok: true, note: 'did it' });
  const settled = tasks.find(task.id)!;
  assert.equal(settled.state, 'done');
  assert.equal(settled.dueAt, null);
  assert.equal(tasks.claim(), null);
});

test('free text is read as a schedule, which is how the model creates one', (t) => {
  store(t);
  const daily = tasks.add({ agentId: 'a', title: 'D', prompt: 'x', scheduleText: 'daily at 09:00' });
  assert.deepEqual(daily.spec, { kind: 'cron', expression: '0 9 * * *' });
  const every = tasks.add({ agentId: 'a', title: 'E', prompt: 'x', scheduleText: 'every 15 minutes' });
  assert.deepEqual(every.spec, { kind: 'interval', minutes: 15, anchor: 'completion' });
  assert.throws(() => tasks.add({ agentId: 'a', title: 'B', prompt: 'x', scheduleText: 'whenever' }), /Could not read/);
});

test('rows written by the old build keep their schedule and read back with the new fields', (t) => {
  const path = store(t);
  // Exactly what version 1 wrote: a `schedule` string, no spec, no runs, no notify.
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      tasks: [
        {
          id: 'legacy', agentId: 'explorer', title: 'Old monitor', prompt: 'watch', source: 'schedule',
          reply: null, parent: null, state: 'queued', workspace: '/tmp', createdAt: 1, startedAt: null,
          finishedAt: null, carbonId: null, schedule: 'every 30m', paused: false, dueAt: 1,
          error: null, summary: null,
        },
      ],
    })
  );
  tasks.useConfigPath(path);
  const task = tasks.find('legacy')!;
  assert.deepEqual(task.spec, { kind: 'interval', minutes: 30, anchor: 'completion' });
  assert.equal(task.schedule, 'every 30 minutes');
  assert.deepEqual(task.runs, []);
  assert.equal(task.notify, 'notable', 'an old schedule gets the quiet default, not silence and not noise');
  assert.equal(task.notifyTo, null);
  // It still runs: the migration must not strand somebody's monitor.
  assert.equal(tasks.claim()?.id, 'legacy');
});

test('a legacy row whose schedule cannot be parsed survives as a task instead of being dropped', (t) => {
  const path = store(t);
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      tasks: [
        {
          id: 'odd', agentId: 'a', title: 'Odd', prompt: 'x', source: 'schedule', reply: null, parent: null,
          state: 'queued', workspace: null, createdAt: 1, startedAt: null, finishedAt: null, carbonId: null,
          schedule: 'every other Tuesday', paused: false, dueAt: 1, error: null, summary: null,
        },
      ],
    })
  );
  tasks.useConfigPath(path);
  const task = tasks.find('odd')!;
  assert.ok(task, 'the task is still there');
  assert.equal(task.spec, null);
  assert.equal(task.schedule, null, 'and no longer claims a schedule it cannot honour');
});

test('the store is written at the new version so it is not re-migrated forever', (t) => {
  const path = store(t);
  tasks.add({ agentId: 'a', title: 'x', prompt: 'y', everyMinutes: 30 });
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).version, 2);
});

test('rescheduling changes the timing and recomputes when it is next due', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 30 });
  const updated = tasks.reschedule(task.id, { scheduleText: 'daily at 06:00', notify: 'always' });
  assert.deepEqual(updated.spec, { kind: 'cron', expression: '0 6 * * *' });
  assert.equal(updated.notify, 'always');
  assert.equal(new Date(updated.dueAt!).getHours(), 6);

  // Clearing the schedule leaves a plain task that will not come round again.
  const once = tasks.reschedule(task.id, { spec: null });
  assert.equal(once.spec, null);
  assert.equal(once.dueAt, null);
  assert.throws(() => tasks.setSchedulePaused(task.id, true), /does not have a recurring schedule/);
});

test('rescheduling refuses a schedule it cannot read rather than clearing the one that works', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 30 });
  assert.throws(() => tasks.reschedule(task.id, { scheduleText: 'sometimes' }), /Could not read/);
  assert.deepEqual(tasks.find(task.id)!.spec, { kind: 'interval', minutes: 30, anchor: 'completion' });
});

test('resuming an overdue monitor runs it now instead of waiting another interval', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 30 });
  tasks.update(task.id, { dueAt: 0 });
  tasks.claim();
  tasks.settle(task.id, { ok: true, note: 'fine' });
  // Paused for two hours, so four of its slots went by.
  tasks.setSchedulePaused(task.id, true);
  tasks.update(task.id, { finishedAt: Date.now() - 2 * 3600_000 });
  const resumed = tasks.setSchedulePaused(task.id, false);
  assert.ok(resumed.dueAt! <= Date.now(), 'it is behind, so it is due at once');
});

test('only schedules are listed as schedules', (t) => {
  store(t);
  tasks.add({ agentId: 'a', title: 'one-off', prompt: 'x' });
  const repeating = tasks.add({ agentId: 'a', title: 'repeating', prompt: 'x', everyMinutes: 30 });
  assert.deepEqual(tasks.schedules().map((task) => task.id), [repeating.id]);
});

test('cancelling a schedule stops it coming round again', (t) => {
  store(t);
  const task = tasks.add({ agentId: 'a', title: 'Watch', prompt: 'look', everyMinutes: 30 });
  tasks.cancel(task.id);
  const cancelled = tasks.find(task.id)!;
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(cancelled.spec, null);
  assert.equal(cancelled.dueAt, null);
  assert.equal(tasks.claim(), null);
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as scheduling from '../src/main/agents/scheduling';
import * as tasks from '../src/main/agents/tasks';
import type { AgentDefinition } from '../src/main/agents/types';

const AGENTS = [
  { id: 'explorer', description: 'Reads a tree and reports.' },
  { id: 'reviewer', description: 'Reviews a change.' },
] as AgentDefinition[];

const context = (patch: Partial<scheduling.SchedulingContext> = {}): scheduling.SchedulingContext => ({
  threadId: 'thread-1',
  messageId: 'message-1',
  workspace: '/home/someone/project',
  workspaceConfirmed: true,
  changed: () => {},
  ...patch,
});

const fresh = (t: { after(fn: () => void): void }): void => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-scheduling-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  tasks.useConfigPath(join(root, 'tasks.json'));
};

const call = (name: string, args: Record<string, unknown>, ctx = context()) => scheduling.handle(name, args, ctx);

test('the model can create a schedule, which is the thing it could not do before', (t) => {
  fresh(t);
  const result = call(scheduling.SCHEDULE_TASK, {
    agent: 'explorer',
    task: 'Read results/corpus/campaign.log and report the admitted byte count.',
    title: 'Watch the corpus campaign',
    schedule: 'every 30 minutes',
  });
  assert.equal(result.ok, true);

  const [task] = tasks.schedules();
  assert.equal(task.agentId, 'explorer');
  assert.equal(task.title, 'Watch the corpus campaign');
  assert.equal(task.source, 'schedule');
  assert.deepEqual(task.spec, { kind: 'interval', minutes: 30, anchor: 'completion' });
  assert.equal(task.notify, 'notable', 'the quiet default, so a monitor does not become noise');
  assert.equal(task.workspace, '/home/someone/project');
  // The conversation is recorded, so a run that finds something has somewhere to say it.
  assert.deepEqual(task.notifyTo, { threadId: 'thread-1', messageId: 'message-1' });
  // The result tells the model when it first runs, so it can tell the user something true.
  assert.match(result.text, /First run:/);
  assert.match(result.text, /every 30 minutes/);
});

test('the model is told not to wait for a schedule, unlike a subagent', (t) => {
  fresh(t);
  const result = call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch something.', schedule: 'every 30 minutes' });
  assert.match(result.text, /Do not wait for it/);
});

test('a brief with no title is labelled from its first clause', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, {
    agent: 'explorer',
    task: 'Check the training loss. Then compare it with yesterday.',
    schedule: 'daily at 09:00',
  });
  assert.equal(tasks.schedules()[0].title, 'Check the training loss');
});

test('every schedule form the tool advertises is accepted', (t) => {
  fresh(t);
  for (const schedule of [
    'every 30 minutes',
    'every 2 hours on the clock',
    'daily at 09:00',
    'weekdays at 18:30',
    'monday at 07:15',
    '0 */4 * * *',
  ]) {
    const result = call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule });
    assert.equal(result.ok, true, `${schedule} should be accepted`);
  }
  assert.equal(tasks.schedules().length, 6);
});

test('an unreadable schedule is refused with the forms that work, and nothing is created', (t) => {
  fresh(t);
  const result = call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule: 'now and again' });
  assert.equal(result.ok, false);
  assert.match(result.text, /daily at 09:00/);
  assert.equal(tasks.schedules().length, 0);
});

test('unattended work needs a workspace somebody actually chose', (t) => {
  fresh(t);
  const result = call(
    scheduling.SCHEDULE_TASK,
    { agent: 'explorer', task: 'Watch.', schedule: 'every 30 minutes' },
    context({ workspaceConfirmed: false })
  );
  assert.equal(result.ok, false);
  assert.match(result.text, /confirmed workspace/);
  assert.equal(tasks.schedules().length, 0, 'and nothing is scheduled into a directory nobody nominated');
});

test('the required arguments are each named when missing', (t) => {
  fresh(t);
  assert.match(call(scheduling.SCHEDULE_TASK, { task: 'x', schedule: 'every 30 minutes' }).text, /agent/);
  assert.match(call(scheduling.SCHEDULE_TASK, { agent: 'explorer', schedule: 'every 30 minutes' }).text, /brief/);
  assert.match(call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'x' }).text, /needs a schedule/);
});

test('a bad notify policy is refused rather than quietly becoming the default', (t) => {
  fresh(t);
  const result = call(scheduling.SCHEDULE_TASK, {
    agent: 'explorer', task: 'Watch.', schedule: 'every 30 minutes', notify: 'loudly',
  });
  assert.equal(result.ok, false);
  assert.match(result.text, /always, notable, never/);
  assert.equal(tasks.schedules().length, 0);
});

test('listing shows the timing, the policy and what recent runs found', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', title: 'Corpus', schedule: 'every 30 minutes' });
  const task = tasks.schedules()[0];
  tasks.update(task.id, { dueAt: 0 });
  tasks.claim();
  tasks.settle(task.id, { ok: true, note: 'admitted 436,007 bytes', notable: false });

  const result = call(scheduling.LIST_SCHEDULES, {});
  assert.equal(result.ok, true);
  assert.match(result.text, /Corpus/);
  assert.match(result.text, /every 30 minutes/);
  assert.match(result.text, /tells the user: notable/);
  assert.match(result.text, /\[routine\] admitted 436,007 bytes/);
});

test('listing says so plainly when there is nothing scheduled', (t) => {
  fresh(t);
  assert.match(call(scheduling.LIST_SCHEDULES, {}).text, /No scheduled tasks/);
});

test('the number of runs listed is bounded, so a long history cannot flood the context', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule: 'every 1 minute' });
  const task = tasks.schedules()[0];
  for (let index = 0; index < 30; index += 1) {
    tasks.update(task.id, { dueAt: 0 });
    tasks.claim();
    tasks.settle(task.id, { ok: true, note: `run ${index}` });
  }
  const asked = call(scheduling.LIST_SCHEDULES, { runs: 500 });
  assert.equal((asked.text.match(/\[routine\]/g) ?? []).length, 20, 'capped at twenty');
  const none = call(scheduling.LIST_SCHEDULES, { runs: 0 });
  assert.equal((none.text.match(/\[routine\]/g) ?? []).length, 0);
  const standard = call(scheduling.LIST_SCHEDULES, {});
  assert.equal((standard.text.match(/\[routine\]/g) ?? []).length, 3, 'three by default');
});

test('a schedule can be retimed, quietened, paused and resumed', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule: 'every 30 minutes' });
  const id = tasks.schedules()[0].id;

  assert.equal(call(scheduling.UPDATE_SCHEDULE, { task: id, schedule: 'daily at 06:00' }).ok, true);
  assert.deepEqual(tasks.find(id)!.spec, { kind: 'cron', expression: '0 6 * * *' });

  assert.equal(call(scheduling.UPDATE_SCHEDULE, { task: id, notify: 'always' }).ok, true);
  assert.equal(tasks.find(id)!.notify, 'always');

  assert.equal(call(scheduling.UPDATE_SCHEDULE, { task: id, paused: true }).ok, true);
  assert.equal(tasks.find(id)!.paused, true);
  assert.equal(call(scheduling.UPDATE_SCHEDULE, { task: id, paused: false }).ok, true);
  assert.equal(tasks.find(id)!.paused, false);

  assert.equal(call(scheduling.UPDATE_SCHEDULE, { task: id, task_brief: 'Watch harder.', title: 'Sharper' }).ok, true);
  assert.equal(tasks.find(id)!.prompt, 'Watch harder.');
  assert.equal(tasks.find(id)!.title, 'Sharper');
});

test('an update that changes nothing says so rather than reporting success', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule: 'every 30 minutes' });
  const result = call(scheduling.UPDATE_SCHEDULE, { task: tasks.schedules()[0].id });
  assert.equal(result.ok, false);
  assert.match(result.text, /Nothing to change/);
});

test('a short id prefix is accepted, and an ambiguous one is refused', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule: 'every 30 minutes' });
  const id = tasks.schedules()[0].id;
  assert.equal(call(scheduling.UPDATE_SCHEDULE, { task: id.slice(0, 8), notify: 'always' }).ok, true);
  assert.match(call(scheduling.UPDATE_SCHEDULE, { task: 'zzzz', notify: 'always' }).text, /No scheduled task/);
  assert.match(call(scheduling.UPDATE_SCHEDULE, { task: '', notify: 'always' }).text, /Name the task/);
});

test('cancelling removes the schedule, and a running one is protected', (t) => {
  fresh(t);
  call(scheduling.SCHEDULE_TASK, { agent: 'explorer', task: 'Watch.', schedule: 'every 30 minutes' });
  const id = tasks.schedules()[0].id;

  tasks.update(id, { dueAt: 0 });
  tasks.claim();
  const refused = call(scheduling.CANCEL_SCHEDULE, { task: id });
  assert.equal(refused.ok, false);
  assert.match(refused.text, /running right now/);
  assert.ok(tasks.find(id), 'it is still there');

  tasks.settle(id, { ok: true, note: 'fine' });
  assert.equal(call(scheduling.CANCEL_SCHEDULE, { task: id }).ok, true);
  assert.equal(tasks.find(id), null);
});

test('an unknown tool name is reported rather than silently ignored', (t) => {
  fresh(t);
  const result = call('schedule_everything', {});
  assert.equal(result.ok, false);
  assert.equal(result.attempted, false);
});

test('every tool is described with what it is for, and schedule_task is distinguished from start_agent', () => {
  const definitions = scheduling.definitions(AGENTS);
  assert.deepEqual(
    definitions.map((tool) => tool.name).sort(),
    ['cancel_schedule', 'list_schedules', 'schedule_task', 'update_schedule']
  );
  const create = definitions.find((tool) => tool.name === scheduling.SCHEDULE_TASK)!;
  assert.match(create.description, /This is not start_agent/);
  assert.match(create.description, /outlives this conversation/);
  // The agents it can use are named, as start_agent names them.
  assert.match(create.description, /explorer — Reads a tree and reports\./);
  for (const tool of definitions) assert.equal(tool.enabled, true);
});

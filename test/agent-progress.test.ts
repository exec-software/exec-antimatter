import assert from 'node:assert/strict';
import test from 'node:test';
import * as progress from '../src/main/agents/progress';
import type { Task, TaskRun } from '../src/main/agents/types';
import type { ToolRuntime } from '../src/main/toolLoop';

const bare = (): ToolRuntime => ({
  enabledTools: () => [],
  callTool: async () => ({ ok: true, text: 'from the real runtime', attempted: true }),
});

const run = (patch: Partial<TaskRun> = {}): TaskRun => ({
  startedAt: 1, finishedAt: 2, ok: true, summary: '2 round(s)', error: null, carbonId: 'c1',
  notable: false, note: 'nothing new', ...patch,
});

const task = (patch: Partial<Task> = {}): Task => ({
  id: 't', agentId: 'a', title: 'Watch', prompt: 'look', source: 'schedule', reply: null, parent: null,
  state: 'running', workspace: '/tmp', createdAt: 1, startedAt: 1, finishedAt: null, carbonId: null,
  schedule: 'every 30 minutes', spec: { kind: 'interval', minutes: 30, anchor: 'completion' },
  paused: false, dueAt: null, error: null, summary: null, runs: [], notify: 'notable', notifyTo: null,
  ...patch,
});

test('the tool is offered to a scheduled run and withheld from everything else', () => {
  assert.equal(progress.wants(task()), true);
  assert.equal(progress.wants(task({ notify: 'never' })), false, 'nothing to report to');
  assert.equal(progress.wants(task({ spec: null, schedule: null, source: 'manual' })), false, 'a one-off reports to its caller');
});

test('a run reports what it found, and the wrapper remembers it', async () => {
  const { runtime, progress: read } = progress.withProgress(bare(), null);
  assert.deepEqual(read(), { notable: false, note: '', reported: false });

  const result = await runtime.callTool(progress.SERVER_ID, progress.REPORT_PROGRESS, {
    notable: true,
    note: 'Training stopped at step 1,200 with a CUDA error.',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(read(), {
    notable: true,
    note: 'Training stopped at step 1,200 with a CUDA error.',
    reported: true,
  });
});

test('a quiet report is a real answer, and the run is told it was not an interruption', async () => {
  const { runtime, progress: read } = progress.withProgress(bare(), null);
  const result = await runtime.callTool(progress.SERVER_ID, progress.REPORT_PROGRESS, {
    notable: false,
    note: 'Still at 0.82 accept, nothing changed.',
  });
  assert.match(result.text, /not being interrupted/);
  assert.equal(read().notable, false);
  assert.equal(read().reported, true, 'it did answer');
});

test('a report with no note is refused, since the note is the whole message', async () => {
  const { runtime, progress: read } = progress.withProgress(bare(), null);
  const result = await runtime.callTool(progress.SERVER_ID, progress.REPORT_PROGRESS, { notable: true, note: '   ' });
  assert.equal(result.ok, false);
  assert.equal(read().reported, false);
});

test('a very long note is bounded rather than carried whole into a notification', async () => {
  const { runtime, progress: read } = progress.withProgress(bare(), null);
  await runtime.callTool(progress.SERVER_ID, progress.REPORT_PROGRESS, { notable: true, note: 'x'.repeat(5_000) });
  assert.ok(read().note.length <= 2_001);
  assert.match(read().note, /…$/);
});

test('reporting twice takes the later call, which is the run changing its mind', async () => {
  const { runtime, progress: read } = progress.withProgress(bare(), null);
  await runtime.callTool(progress.SERVER_ID, progress.REPORT_PROGRESS, { notable: false, note: 'looks fine' });
  await runtime.callTool(progress.SERVER_ID, progress.REPORT_PROGRESS, { notable: true, note: 'actually it died' });
  assert.deepEqual(read(), { notable: true, note: 'actually it died', reported: true });
});

test('the wrapper passes every other call through untouched', async () => {
  const { runtime } = progress.withProgress(bare(), null);
  const result = await runtime.callTool('some.other.server', 'read_file', {});
  assert.equal(result.text, 'from the real runtime');
  const unknown = await runtime.callTool(progress.SERVER_ID, 'report_everything', {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.attempted, false);
});

test('the tool is added to whatever the run already had', () => {
  const { runtime } = progress.withProgress(bare(), null);
  const offered = runtime.enabledTools();
  assert.equal(offered.length, 1);
  assert.equal(offered[0].tool.name, progress.REPORT_PROGRESS);
});

test('the last run is put in front of the next one, so it can notice change', () => {
  const described = progress.definition(run({ note: 'at step 900', notable: true })).description;
  assert.match(described, /at step 900/);
  assert.match(described, /sent to the user as notable/);
  assert.match(described, /Do not report the same thing again/);
  // A first run has nothing to carry and should not be told about a run that never happened.
  assert.doesNotMatch(progress.definition(null).description, /last run/);
});

test('notable governs whether a healthy run reaches the person', () => {
  const quiet = { notable: false, note: 'nothing new', reported: true };
  const loud = { notable: true, note: 'it finished', reported: true };
  assert.equal(progress.shouldNotify('notable', { ok: true }, quiet).notify, false);
  assert.equal(progress.shouldNotify('notable', { ok: true }, loud).notify, true);
  assert.equal(progress.shouldNotify('always', { ok: true }, quiet).notify, true, 'always means always');
  assert.equal(progress.shouldNotify('never', { ok: true }, loud).notify, false, 'never overrides the run');
});

test('a failed run reaches the person whatever it did or did not report', () => {
  const silent = { notable: false, note: '', reported: false };
  const failure = progress.shouldNotify('notable', { ok: false, error: 'the host was unreachable' }, silent);
  assert.equal(failure.notify, true);
  assert.equal(failure.note, 'the host was unreachable', 'and the reason is what they are told');

  // A monitor whose own run broke has stopped monitoring, which is the state most worth hearing
  // about -- but `never` is still an instruction, not a suggestion.
  assert.equal(progress.shouldNotify('never', { ok: false, error: 'broke' }, silent).notify, false);
});

test('a failure with no reason still says something rather than notifying with an empty body', () => {
  const result = progress.shouldNotify('notable', { ok: false, error: null }, { notable: false, note: '', reported: false });
  assert.equal(result.notify, true);
  assert.equal(result.note, 'The run failed without saying why.');
});

test('a run that reported keeps its own words even when it also failed', () => {
  const result = progress.shouldNotify(
    'notable',
    { ok: false, error: 'it reached its round ceiling' },
    { notable: true, note: 'the loss went to NaN at step 300', reported: true }
  );
  assert.equal(result.notify, true);
  assert.equal(result.note, 'the loss went to NaN at step 300');
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ChatRequest, StreamResult, ToolCall } from '../src/api/types';
import * as progress from '../src/main/agents/progress';
import * as profiles from '../src/main/agents/profiles';
import * as registry from '../src/main/agents/registry';
import * as runner from '../src/main/agents/runner';
import * as tasks from '../src/main/agents/tasks';
import * as transcripts from '../src/main/agents/transcripts';
import * as carbon from '../src/main/carbon';
import type { StreamingProvider } from '../src/main/toolLoop';
import type { Task } from '../src/main/agents/types';

const tool = (name: string) => ({
  serverId: 'antimatter',
  serverName: 'Antimatter tools',
  tool: { name, description: name, inputSchema: { type: 'object', properties: {} }, enabled: true },
});

/** A tool call aimed at the progress server, named the way the loop encodes server ids. */
const reportCall = (id: string, args: Record<string, unknown>): ToolCall => ({
  id,
  type: 'function',
  function: {
    name: `${progress.SERVER_ID.replace(/[^a-zA-Z0-9_-]/g, '_')}__${progress.REPORT_PROGRESS}`,
    arguments: JSON.stringify(args),
  },
});

interface World {
  workspace: string;
  requests: ChatRequest[];
  notable: { task: Task; note: string }[];
}

function world(
  t: { after(fn: () => unknown): void },
  script: (request: ChatRequest) => Promise<StreamResult>
): World {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-scheduled-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  registry.useRoot(join(root, 'agents'));
  registry.ensureSeeded();
  profiles.useRoot(join(root, 'profiles'));
  tasks.useConfigPath(join(root, 'tasks.json'));
  carbon.useRoot(join(root, 'carbons'));
  transcripts.useRoot?.(join(root, 'transcripts'));

  const world: World = { workspace: join(root, 'work'), requests: [], notable: [] };
  const provider: StreamingProvider = {
    async stream(request, callback) {
      world.requests.push(request);
      const result = await script(request);
      if (result.content) callback({ id: 'chunk', content: result.content });
      return result;
    },
  };
  runner.configure({
    resolveProvider: () => ({
      provider, providerId: 'sub', model: 'sub-model', maxOutputTokens: 1000, budgetTokens: 100_000, sourceName: 'Sub',
    }),
    defaultWorkspace: () => world.workspace,
    defaultWorkspaceConfirmed: () => true,
    onActivity: () => undefined,
    onContent: () => undefined,
    onChange: () => undefined,
    onResult: () => undefined,
    onNotable: (task, note) => world.notable.push({ task, note }),
    createRuntime: async () => ({
      enabledTools: () => [tool('read_file')],
      async callTool(_server, name) {
        return { ok: true, text: `${name} ok` };
      },
      shutdown: async () => undefined,
    }),
  });
  return world;
}

const schedule = (notify: 'always' | 'notable' | 'never' = 'notable'): Task =>
  tasks.add({
    agentId: 'explorer',
    title: 'Watch the campaign',
    prompt: 'Read the log and report the admitted byte count.',
    source: 'schedule',
    scheduleText: 'every 30 minutes',
    notify,
    notifyTo: { threadId: 'thread-1', messageId: 'message-1' },
  });

const hasReported = (request: ChatRequest) => request.messages.some((message) => message.role === 'tool');

test('a scheduled run is offered the progress tool and its report reaches the person', async (t) => {
  const seen = world(t, async (request) =>
    hasReported(request)
      ? { content: 'Reported.', toolCalls: [] }
      : { content: '', toolCalls: [reportCall('p1', { notable: true, note: 'The campaign halted: accept rate 0.04.' })] }
  );
  const task = schedule();

  tasks.update(task.id, { dueAt: 0 });
  const claimed = tasks.claim()!;
  await runner.runNow(claimed);

  const run = tasks.lastRun(task.id)!;
  assert.equal(run.notable, true);
  assert.equal(run.note, 'The campaign halted: accept rate 0.04.');
  assert.equal(seen.notable.length, 1, 'the person is told once');
  assert.equal(seen.notable[0].note, 'The campaign halted: accept rate 0.04.');
  assert.equal(seen.notable[0].task.id, task.id);
});

test('a routine run is recorded and does not interrupt anybody', async (t) => {
  const seen = world(t, async (request) =>
    hasReported(request)
      ? { content: 'Reported.', toolCalls: [] }
      : { content: '', toolCalls: [reportCall('p1', { notable: false, note: 'Still producing, 436 KB admitted.' })] }
  );
  const task = schedule();
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  const run = tasks.lastRun(task.id)!;
  assert.equal(run.notable, false);
  assert.equal(run.note, 'Still producing, 436 KB admitted.');
  assert.equal(seen.notable.length, 0, 'a quiet run stays quiet');
  // And it is still queued for its next turn.
  assert.equal(tasks.find(task.id)!.state, 'queued');
});

test('a run that does its work and never reports is itself treated as worth knowing', async (t) => {
  // It read the log, answered, and never called the tool. The question the schedule exists to
  // ask went unanswered, and silence must not read as "all is well" -- that is exactly how a
  // monitor that has quietly stopped reporting would look.
  const seen = world(t, async (request) =>
    hasReported(request)
      ? { content: 'I had a look around. All seems well.', toolCalls: [] }
      : { content: '', toolCalls: [{ id: 'r1', type: 'function', function: { name: 'antimatter__read_file', arguments: '{}' } }] }
  );
  const task = schedule();
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  assert.equal(seen.notable.length, 1);
  assert.match(seen.notable[0].note, /without reporting progress/);
  // And the history records it as a run that did not go well, not a clean one.
  const run = tasks.lastRun(task.id)!;
  assert.equal(run.ok, false);
  assert.equal(run.notable, true);
  assert.match(run.error ?? '', /without reporting progress/);
});

test('notify "never" keeps even a failure out of the way, because it was an instruction', async (t) => {
  const seen = world(t, async () => {
    throw new Error('the host was unreachable');
  });
  const task = schedule('never');
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  assert.equal(seen.notable.length, 0);
  assert.match(tasks.lastRun(task.id)!.error ?? '', /unreachable/, 'but it is still in the history');
});

test('a failed run reaches the person under the default policy', async (t) => {
  const seen = world(t, async () => {
    throw new Error('the host was unreachable');
  });
  const task = schedule();
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  assert.equal(seen.notable.length, 1);
  assert.match(seen.notable[0].note, /unreachable/);
});

test('the second run is told what the first one reported', async (t) => {
  let call = 0;
  const seen = world(t, async (request) => {
    if (hasReported(request)) return { content: 'Reported.', toolCalls: [] };
    call += 1;
    return { content: '', toolCalls: [reportCall(`p${call}`, { notable: false, note: `run ${call}` })] };
  });
  const task = schedule();

  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  const second = seen.notable.length;
  assert.equal(second, 0);
  // The brief sent on the second run carries the first run's report.
  const briefs = seen.requests
    .map((request) => request.messages.find((message) => message.role === 'user')?.content ?? '')
    .filter((text) => text.includes('Watch the campaign'));
  assert.ok(briefs.length >= 2, 'both runs sent a brief');
  assert.doesNotMatch(briefs[0], /Where this task stood/, 'the first run has nothing to carry');
  assert.match(briefs[briefs.length - 1], /Where this task stood at its last run/);
  assert.match(briefs[briefs.length - 1], /run 1/);
  assert.match(briefs[briefs.length - 1], /Report what has changed/);
});

test('the progress tool is not offered to a one-off task, which answers its caller instead', async (t) => {
  const seen = world(t, async () => ({ content: 'Done.', toolCalls: [] }));
  const task = tasks.add({ agentId: 'explorer', title: 'One look', prompt: 'look once' });
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  const offered = seen.requests.flatMap((request) => (request.tools ?? []).map((entry) => entry.function?.name ?? ''));
  assert.ok(!offered.some((name) => name.includes(progress.REPORT_PROGRESS)), 'no progress tool for a one-off');
  assert.equal(seen.notable.length, 0);
});

test('two runs of one schedule write two transcripts, so the history is readable all the way down', async (t) => {
  world(t, async (request) =>
    hasReported(request)
      ? { content: 'Reported.', toolCalls: [] }
      : { content: '', toolCalls: [reportCall('p1', { notable: false, note: 'fine' })] }
  );
  const task = schedule();

  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);
  tasks.update(task.id, { dueAt: 0 });
  await runner.runNow(tasks.claim()!);

  const carbons = tasks.find(task.id)!.runs.map((run) => run.carbonId);
  assert.equal(carbons.length, 2);
  assert.ok(carbons[0] && carbons[1]);
  assert.notEqual(carbons[0], carbons[1], 'each run has its own');
});

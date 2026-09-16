import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as tasks from '../src/main/agents/tasks';

test('queue is FIFO, cancellation is terminal, and interrupted running work recovers', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-tasks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  tasks.useConfigPath(join(root, 'tasks.json'));

  const first = tasks.add({ agentId: 'a', title: 'first', prompt: 'one' });
  const second = tasks.add({ agentId: 'a', title: 'second', prompt: 'two' });
  tasks.update(first.id, { createdAt: 1 });
  tasks.update(second.id, { createdAt: 2 });

  assert.equal(tasks.claim()?.id, first.id);
  tasks.cancel(first.id);
  tasks.settle(first.id, { ok: true, summary: 'late success' });
  assert.equal(tasks.find(first.id)?.state, 'cancelled');

  assert.equal(tasks.claim()?.id, second.id);
  assert.equal(tasks.requeueRunning(), 1);
  assert.equal(tasks.find(second.id)?.state, 'queued');
  assert.equal(tasks.find(second.id)?.startedAt, null);
});

test('a routed task keeps its reply address, and rows from older builds read back as null', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-tasks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'tasks.json');
  tasks.useConfigPath(path);

  // The address has to survive the round trip through disk: the run that needs it starts after
  // the turn that recorded it is over, and on a scheduled task, after a restart as well.
  const reply = { threadId: 'thread-1', messageId: 'assistant-1' };
  const routed = tasks.add({ agentId: 'researcher', title: 'explore', prompt: 'look around', source: 'router', reply });
  assert.deepEqual(tasks.find(routed.id)?.reply, reply);

  assert.equal(tasks.claim()?.reply?.messageId, 'assistant-1');
  tasks.settle(routed.id, { ok: true, summary: '8 round(s), 7 tool call(s)' });
  assert.deepEqual(tasks.find(routed.id)?.reply, reply, 'settling must not drop the address');

  // Dispatched by hand rather than routed: nothing is waiting, and that is a null, not an absence.
  const manual = tasks.add({ agentId: 'researcher', title: 'manual', prompt: 'go' });
  assert.equal(manual.reply, null);

  // A store written before tasks had the field at all.
  const older = join(root, 'older.json');
  writeFileSync(
    older,
    JSON.stringify({
      version: 1,
      tasks: [{ id: 'old', agentId: 'a', title: 't', prompt: 'p', source: 'manual', state: 'queued', workspace: null, createdAt: 1, startedAt: null, finishedAt: null, carbonId: null, schedule: null, dueAt: null, error: null, summary: null }],
    })
  );
  tasks.useConfigPath(older);
  assert.equal(tasks.find('old')?.reply, null);
});

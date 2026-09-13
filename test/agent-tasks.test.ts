import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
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

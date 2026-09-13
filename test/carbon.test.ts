import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as carbon from '../src/main/carbon';
import type { ToolActivity } from '../src/main/toolLoop';

test('public endpoint strips credentials, query tokens, and fragments', () => {
  assert.equal(
    carbon.publicEndpoint('https://user:password@example.test:8443/v1/?token=secret#fragment'),
    'https://example.test:8443/v1'
  );
  assert.equal(carbon.publicEndpoint('file:///tmp/socket'), undefined);
  assert.equal(carbon.publicEndpoint('not a URL'), undefined);
});

test('carbon headers preserve the non-secret inference endpoint', () => {
  const previousRoot = carbon.location();
  const root = mkdtempSync(join(tmpdir(), 'antimatter-carbon-'));
  carbon.useRoot(root);

  try {
    const record = carbon.ensure({
      threadId: `source-${Date.now()}`,
      model: 'qwen3-coder-30b',
      sourceName: 'beholdd',
      sourceUrl: 'http://127.0.0.1:6768/v1',
      workspace: '/tmp/project',
      accessMode: 'ask',
    });

    const markdown = readFileSync(record.path, 'utf8');
    assert.match(markdown, /\*\*source:\*\* http:\/\/127\.0\.0\.1:6768\/v1/);
  } finally {
    carbon.useRoot(previousRoot);
    rmSync(root, { recursive: true, force: true });
  }
});

test('carbon records an aborted approval as failed and interrupted, never declined', () => {
  const activity: ToolActivity = {
    runId: 'run',
    callId: 'call',
    activityId: '0:0:call',
    approvalId: 'run:0:0:call',
    serverId: 'antimatter',
    serverName: 'Antimatter tools',
    toolName: 'run_command',
    tier: 'danger',
    args: '{\n  "command": "pwd"\n}',
    status: 'failed',
    awaitingApproval: false,
    result: 'Interrupted while waiting for approval to run run_command; nothing ran.',
  };

  const entry = carbon.toolActivityEntry(activity);
  assert.equal(entry.label, 'run_command — failed');
  assert.match(entry.body, /Interrupted while waiting for approval/);
  assert.doesNotMatch(entry.body, /declined/i);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccessMode, ChatRequest, StreamResult } from '../src/api/types';
import { runToolLoop, type StreamingProvider, type ToolRuntime } from '../src/main/toolLoop';

const request: ChatRequest = { messages: [], model: 'm', providerId: 'p' };

/** A turn that writes a file on each of `rounds` rounds, then answers. */
function writingTurn(rounds: number) {
  const wrote: string[] = [];
  const results: StreamResult[] = [];
  for (let round = 0; round < rounds; round += 1) {
    results.push({
      content: '',
      toolCalls: [
        {
          id: `c${round}`,
          type: 'function',
          function: { name: 'antimatter__write_file', arguments: JSON.stringify({ path: `f${round}.txt`, content: 'x' }) },
        },
      ],
    });
  }
  results.push({ content: 'Done.', toolCalls: [] });

  const provider: StreamingProvider = { stream: async () => results.shift()! };
  const runtime: ToolRuntime = {
    enabledTools: () => [
      {
        serverId: 'antimatter',
        serverName: 'Antimatter tools',
        tool: {
          name: 'write_file',
          description: 'Write a file.',
          inputSchema: { type: 'object', properties: {} },
          enabled: true,
        },
      },
    ],
    async callTool(_server, _name, args) {
      wrote.push(String(args.path));
      return { ok: true, text: 'written' };
    },
  };
  return { provider, runtime, wrote };
}

test('a permission change during a turn applies to the next tool call', async () => {
  const model = writingTurn(3);
  // Full access lets a project write through without asking; read-only refuses it outright.
  let mode: AccessMode = 'full';
  await runToolLoop({
    provider: model.provider,
    toolRuntime: model.runtime,
    request,
    runId: 'run',
    mode: 'full',
    currentMode: () => mode,
    onContent: () => undefined,
    onActivity: (activity) => {
      // Tightened by whoever is watching, part-way through the turn.
      if (activity.status === 'done' && activity.toolName === 'write_file') mode = 'read';
    },
    requestApproval: async () => true,
  });

  // The first write ran under Full; the two after it were refused, without restarting the turn.
  assert.deepEqual(model.wrote, ['f0.txt']);
});

test('a turn with no live resolver keeps the mode it was dispatched with', async () => {
  const model = writingTurn(3);
  await runToolLoop({
    provider: model.provider,
    toolRuntime: model.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  assert.deepEqual(model.wrote, ['f0.txt', 'f1.txt', 'f2.txt']);
});

test('loosening mid-turn also takes effect, so a refusal can be reversed without starting again', async () => {
  const model = writingTurn(2);
  let mode: AccessMode = 'read';
  let denied = 0;
  await runToolLoop({
    provider: model.provider,
    toolRuntime: model.runtime,
    request,
    runId: 'run',
    mode: 'read',
    currentMode: () => mode,
    onContent: () => undefined,
    onActivity: (activity) => {
      if (activity.status === 'denied') {
        denied += 1;
        mode = 'full';
      }
    },
    requestApproval: async () => true,
  });
  assert.equal(denied, 1);
  assert.deepEqual(model.wrote, ['f1.txt']);
});

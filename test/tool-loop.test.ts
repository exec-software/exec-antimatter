import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatRequest, StreamResult } from '../src/api/types';
import { runToolLoop, type StreamingProvider, type ToolRuntime } from '../src/main/toolLoop';

const request: ChatRequest = {
  messages: [{ id: 'user', role: 'user', content: 'Use bash.' }],
  model: 'test',
  providerId: 'test',
  useTools: true,
};

function fixture(results: StreamResult[]) {
  const requests: ChatRequest[] = [];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const provider: StreamingProvider = {
    async stream(next, callback) {
      requests.push(next);
      const result = results.shift();
      if (!result) throw new Error('provider script exhausted');
      if (result.content) callback({ id: 'chunk', content: result.content });
      return result;
    },
  };
  const runtime: ToolRuntime = {
    enabledTools: () => [
      {
        serverId: 'antimatter',
        serverName: 'Antimatter tools',
        tool: {
          name: 'run_command',
          description: 'Run Bash.',
          inputSchema: { type: 'object', properties: { command: { type: 'string' } } },
          enabled: true,
        },
      },
    ],
    async callTool(_server, name, args) {
      calls.push({ name, args });
      return { ok: true, text: 'exit 0' };
    },
  };
  return { provider, runtime, requests, calls };
}

const call = {
  id: 'call-1',
  type: 'function' as const,
  function: { name: 'antimatter__run_command', arguments: '{"command":"pwd"}' },
};

test('ordinary auto-selection may finish without a tool', async () => {
  const f = fixture([{ content: 'An explanation.', toolCalls: [] }]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  assert.equal(result.rounds, 1);
  assert.equal(result.toolCalls, 0);
});

test('an explicit required tool gets one corrective retry and then really runs', async () => {
  const f = fixture([
    { content: "I'll run it now.", toolCalls: [] },
    { content: '', toolCalls: [call] },
    { content: 'The command exited successfully.', toolCalls: [] },
  ]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    requiredTool: 'run_command',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(result.rounds, 3);
  assert.equal(result.toolCalls, 1);
  assert.deepEqual(f.calls, [{ name: 'run_command', args: { command: 'pwd' } }]);
  assert.match(
    f.requests[1].messages.find((message) => message.id.startsWith('required_tool_'))?.content ?? '',
    /Call antimatter__run_command now/
  );
});

test('two prose-only responses fail instead of recording imaginary work', async () => {
  const f = fixture([
    { content: "I'll run it.", toolCalls: [] },
    { content: 'Done.', toolCalls: [] },
  ]);
  await assert.rejects(
    runToolLoop({
      provider: f.provider,
      toolRuntime: f.runtime,
      request,
      runId: 'run',
      mode: 'full',
      requiredTool: 'run_command',
      onContent: () => undefined,
      onActivity: () => undefined,
      requestApproval: async () => true,
    }),
    /no required run_command tool call/
  );
  assert.equal(f.calls.length, 0);
});

test('a hallucinated tool name does not satisfy the real-tool requirement', async () => {
  const f = fixture([
    {
      content: '',
      toolCalls: [
        {
          id: 'fake-call',
          type: 'function',
          function: { name: 'imaginary__shell', arguments: '{}' },
        },
      ],
    },
    { content: 'Everything is complete.', toolCalls: [] },
    { content: 'Still complete.', toolCalls: [] },
  ]);

  await assert.rejects(
    runToolLoop({
      provider: f.provider,
      toolRuntime: f.runtime,
      request,
      runId: 'run',
      mode: 'full',
      requireToolCall: true,
      onContent: () => undefined,
      onActivity: () => undefined,
      requestApproval: async () => true,
    }),
    /no tool call after a corrective retry/
  );
  assert.equal(f.calls.length, 0);
});

test('a mandatory-tool run fails before inference when no eligible tools are connected', async () => {
  let streamed = false;
  const runtime: ToolRuntime = {
    enabledTools: () => [],
    callTool: async () => ({ ok: false, text: 'unreachable' }),
  };
  const provider: StreamingProvider = {
    async stream() {
      streamed = true;
      return { content: '', toolCalls: [] };
    },
  };

  await assert.rejects(
    runToolLoop({
      provider,
      toolRuntime: runtime,
      request,
      runId: 'run',
      mode: 'full',
      requireToolCall: true,
      onContent: () => undefined,
      onActivity: () => undefined,
      requestApproval: async () => true,
    }),
    /no eligible tools are connected and enabled/
  );
  assert.equal(streamed, false);
});

test('isolated-runtime connection failures are surfaced without spending an inference request', async () => {
  let streamed = false;
  const activities: string[] = [];
  const runtime: ToolRuntime = {
    enabledTools: () => [],
    connectionErrors: () => [
      { serverId: 'broken', serverName: 'Broken tools', message: 'spawn ENOENT' },
    ],
    callTool: async () => ({ ok: false, text: 'unreachable', attempted: false }),
  };
  const provider: StreamingProvider = {
    async stream() {
      streamed = true;
      return { content: '', toolCalls: [] };
    },
  };

  await assert.rejects(
    runToolLoop({
      provider,
      toolRuntime: runtime,
      request,
      runId: 'run',
      mode: 'full',
      requireToolCall: true,
      workspace: '/workspace',
      onContent: () => undefined,
      onActivity: (activity) => activities.push(`${activity.toolName}:${activity.result}`),
      requestApproval: async () => true,
    }),
    /Broken tools: spawn ENOENT/
  );
  assert.equal(streamed, false);
  assert.deepEqual(activities, ['connect:spawn ENOENT']);
});

test('transcript checkpoints keep a tool request paired with its result when the next stream fails', async () => {
  const f = fixture([{ content: '', toolCalls: [call] }]);
  const checkpoints: ChatRequest['messages'][] = [];

  await assert.rejects(
    runToolLoop({
      provider: f.provider,
      toolRuntime: f.runtime,
      request,
      runId: 'run',
      mode: 'full',
      onContent: () => undefined,
      onActivity: () => undefined,
      onTranscript: (messages) => checkpoints.push(messages),
      requestApproval: async () => true,
    }),
    /provider script exhausted/
  );

  const final = checkpoints.at(-1) ?? [];
  const assistant = final.find((message) => message.toolCalls?.some((entry) => entry.id === call.id));
  const tool = final.find((message) => message.role === 'tool' && message.toolCallId === call.id);
  assert.ok(assistant);
  assert.ok(tool);
  assert.equal(tool.content, 'exit 0');
});

test('cancellation on the last tool of the last round is cancellation, not the round limit', async () => {
  const controller = new AbortController();
  const f = fixture([{ content: '', toolCalls: [call] }]);
  f.runtime.callTool = async () => {
    controller.abort();
    return { ok: false, text: 'aborted' };
  };

  await assert.rejects(
    runToolLoop({
      provider: f.provider,
      toolRuntime: f.runtime,
      request,
      runId: 'run',
      mode: 'full',
      maxRounds: 1,
      signal: controller.signal,
      onContent: () => undefined,
      onActivity: () => undefined,
      requestApproval: async () => true,
    }),
    /run was cancelled/
  );
});

test('approval waits are cancellable and their ids are scoped to the run', async () => {
  const controller = new AbortController();
  const f = fixture([{ content: '', toolCalls: [call] }]);
  let approvalId: string | undefined;
  const activities: Array<{ status: string; awaitingApproval?: boolean; result?: string }> = [];
  const running = runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run-a',
    mode: 'ask',
    signal: controller.signal,
    onContent: () => undefined,
    onActivity: (activity) => {
      if (activity.awaitingApproval) approvalId = activity.approvalId;
      activities.push({
        status: activity.status,
        awaitingApproval: activity.awaitingApproval,
        result: activity.result,
      });
    },
    requestApproval: async () => new Promise<boolean>(() => {}),
  });

  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(approvalId, 'run-a:0:0:call-1');
  controller.abort();
  await assert.rejects(running, /run was cancelled/);
  assert.deepEqual(
    activities.map(({ status, awaitingApproval }) => ({ status, awaitingApproval })),
    [
      { status: 'pending', awaitingApproval: true },
      { status: 'failed', awaitingApproval: false },
    ]
  );
  assert.match(activities[1].result ?? '', /Interrupted while waiting for approval/);
  assert.doesNotMatch(activities[1].result ?? '', /declined/i);
  assert.equal(f.calls.length, 0);
});

test('an explicit approval refusal remains a declined tool event', async () => {
  const f = fixture([{ content: '', toolCalls: [call] }]);
  const activities: Array<{ status: string; awaitingApproval?: boolean; result?: string }> = [];

  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run-a',
    mode: 'ask',
    maxRounds: 1,
    onContent: () => undefined,
    onActivity: (activity) => {
      activities.push({
        status: activity.status,
        awaitingApproval: activity.awaitingApproval,
        result: activity.result,
      });
    },
    requestApproval: async () => false,
  });

  assert.equal(result.reason, 'limit');
  assert.deepEqual(
    activities.map(({ status, awaitingApproval }) => ({ status, awaitingApproval })),
    [
      { status: 'pending', awaitingApproval: true },
      { status: 'denied', awaitingApproval: false },
    ]
  );
  assert.match(activities[1].result ?? '', /was declined/);
  assert.equal(f.calls.length, 0);
});

test('renderer-loss cancellation cannot masquerade as a declined approval', async () => {
  const controller = new AbortController();
  const f = fixture([{ content: '', toolCalls: [call] }]);
  const activities: Array<{ status: string; awaitingApproval?: boolean; result?: string }> = [];
  const running = runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run-reload',
    mode: 'ask',
    signal: controller.signal,
    onContent: () => undefined,
    onActivity: (activity) => {
      activities.push({
        status: activity.status,
        awaitingApproval: activity.awaitingApproval,
        result: activity.result,
      });
    },
    // Mirrors the interactive main-process adapter, which resolves its boolean wait when the
    // renderer-owned signal aborts. The loop must still distinguish that from a clicked Decline.
    requestApproval: async (_activity, signal) =>
      new Promise<boolean>((resolve) => {
        const interrupted = () => resolve(false);
        if (signal?.aborted) interrupted();
        else signal?.addEventListener('abort', interrupted, { once: true });
      }),
  });

  await new Promise<void>((resolve) => setImmediate(resolve));
  controller.abort('antimatter:renderer-lost');
  await assert.rejects(running, /run was cancelled/);
  assert.deepEqual(
    activities.map(({ status, awaitingApproval }) => ({ status, awaitingApproval })),
    [
      { status: 'pending', awaitingApproval: true },
      { status: 'failed', awaitingApproval: false },
    ]
  );
  assert.match(activities[1].result ?? '', /Interrupted while waiting for approval/);
  assert.doesNotMatch(activities[1].result ?? '', /declined/i);
  assert.equal(f.calls.length, 0);
});

test('reused provider fallback call ids still create distinct approval occurrences', async () => {
  const f = fixture([
    { content: '', toolCalls: [call] },
    { content: '', toolCalls: [call] },
  ]);
  const approvals: string[] = [];

  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run-a',
    mode: 'ask',
    maxRounds: 2,
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async (activity) => {
      approvals.push(activity.approvalId ?? '');
      return false;
    },
  });

  assert.equal(result.reason, 'limit');
  assert.deepEqual(approvals, ['run-a:0:0:call-1', 'run-a:1:0:call-1']);
});

test('a tool server lost between rounds is removed from the next inference request', async () => {
  const f = fixture([
    { content: '', toolCalls: [call] },
    { content: 'The first call completed.', toolCalls: [] },
  ]);
  const definitions = f.runtime.enabledTools();
  let connected = true;
  f.runtime.enabledTools = () => (connected ? definitions : []);
  f.runtime.callTool = async () => {
    connected = false;
    return { ok: true, text: 'exit 0', attempted: true };
  };

  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(result.reason, 'finished');
  assert.equal(f.requests[0].tools?.length, 1);
  assert.equal(f.requests[1].tools, undefined);
});

test('a reply that spent its whole budget thinking is reported as truncated, not finished', async () => {
  // What a reasoning model returns when max_tokens runs out mid-thought: nothing in content,
  // everything in reasoning_content, finish_reason 'length'.
  const f = fixture([
    { content: '', toolCalls: [call] },
    { content: '', toolCalls: [], reasoning: 'Let me consider the workspace...', finishReason: 'length' },
  ]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(result.reason, 'truncated', 'an answer that never arrived is not a finished turn');
  assert.equal(result.toolCalls, 1);
  // The transcript has to say why it is empty; silence here is the bug being fixed.
  const last = result.transcript.at(-1)!;
  assert.equal(last.role, 'assistant');
  assert.match(last.content, /output limit/);
  assert.match(last.content, /reasoning/);
});

test('an ordinary empty reply with no reasoning is still an ordinary finish', async () => {
  const f = fixture([{ content: '', toolCalls: [], finishReason: 'stop' }]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  assert.equal(result.reason, 'finished', 'only a budget-exhausted reply counts as truncated');
});

test('an unattended run stopped at its ceiling is asked for a report, with its tools withdrawn', async () => {
  const f = fixture([
    { content: 'Let me check the workspace.', toolCalls: [call] },
    { content: 'Let me check whether ImageTk is available.', toolCalls: [{ ...call, id: 'call-2' }] },
    { content: 'Built nothing yet: ImageTk is missing, and a virtual environment would fix that.', toolCalls: [] },
  ]);
  const streamed: string[] = [];
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    maxRounds: 2,
    reportWhenStopped: true,
    onContent: (chunk) => streamed.push(chunk),
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  // Still a stop at the ceiling, and still two rounds: the report is not another round of work.
  assert.equal(result.reason, 'limit');
  assert.equal(result.rounds, 2);
  assert.equal(result.toolCalls, 2);
  assert.equal(f.requests.length, 3);

  const asked = f.requests[2];
  assert.equal(asked.tools, undefined, 'the report request must not offer tools');
  // The loop hands its own growing array to every request, so look the prompt up by id.
  const prompt = asked.messages.find((message) => message.id === 'report_2');
  assert.equal(prompt?.role, 'user');
  assert.match(prompt?.content ?? '', /last of your 2 rounds[\s\S]*Write your report now/);

  // The report is the end of what the person reads, set apart from the sentence it follows.
  assert.match(result.content, /ImageTk is available\.\n\nBuilt nothing yet/);
  assert.equal(streamed.join(''), result.content);
  assert.equal(result.transcript.at(-1)!.role, 'assistant');
  assert.match(result.transcript.at(-1)!.content, /virtual environment/);
});

test('a run stopped for repeating itself reports too, and says why it was stopped', async () => {
  const f = fixture([
    { content: '', toolCalls: [call] },
    { content: '', toolCalls: [{ ...call, id: 'call-2' }] },
    { content: '', toolCalls: [{ ...call, id: 'call-3' }] },
    { content: 'pwd kept printing the same directory; the build script is not there.', toolCalls: [] },
  ]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    reportWhenStopped: true,
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(result.reason, 'stalled');
  assert.equal(result.rounds, 3);
  const prompt = f.requests[3].messages.find((message) => message.id === 'report_3');
  assert.match(prompt?.content ?? '', /same tool call with the same arguments 3 times/);
  // Nothing came before the report, so nothing separates it.
  assert.equal(result.content, 'pwd kept printing the same directory; the build script is not there.');
});

test('interactive turns are not asked for a report — they can simply be told to continue', async () => {
  const f = fixture([
    { content: '', toolCalls: [call] },
    { content: 'Unreachable.', toolCalls: [] },
  ]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    maxRounds: 1,
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  assert.equal(result.reason, 'limit');
  assert.equal(f.requests.length, 1);
});

test('a report that cannot be had leaves the run stopped, not crashed', async () => {
  const f = fixture([{ content: 'Working on it.', toolCalls: [call] }]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    maxRounds: 1,
    reportWhenStopped: true,
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  // The fixture's script is exhausted, so the report request throws.
  assert.equal(result.reason, 'limit');
  assert.equal(result.content, 'Working on it.');
});

test('a run cancelled while it reports is cancelled, not stopped at the ceiling', async () => {
  const controller = new AbortController();
  const provider: StreamingProvider = {
    async stream(next) {
      if (!next.tools) {
        controller.abort();
        throw new Error('the turn was stopped');
      }
      return { content: '', toolCalls: [call] };
    },
  };
  const f = fixture([]);
  await assert.rejects(
    runToolLoop({
      provider,
      toolRuntime: f.runtime,
      request,
      runId: 'run',
      mode: 'full',
      maxRounds: 1,
      signal: controller.signal,
      reportWhenStopped: true,
      onContent: () => undefined,
      onActivity: () => undefined,
      requestApproval: async () => true,
    }),
    /cancelled/
  );
});

test('a call cut off by the output limit is explained as that, and never run', async () => {
  // What llama.cpp streams when max_tokens runs out inside a write_file: a named call whose
  // arguments stop mid-string, and finish_reason "length".
  const complete = { ...call, id: 'call-a' };
  const truncated = {
    id: 'call-b',
    type: 'function' as const,
    function: { name: 'antimatter__run_command', arguments: '{"command":"cat > paint.py <<EOF\\nimport tkin' },
  };
  const f = fixture([
    { content: '', toolCalls: [complete, truncated], finishReason: 'length' },
    { content: 'I will write it in parts.', toolCalls: [] },
  ]);
  const activity: string[] = [];
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: (event) => activity.push(`${event.callId}:${event.status}`),
    requestApproval: async () => true,
  });

  // The complete call before it still ran; the cut-off one did not.
  assert.deepEqual(f.calls, [{ name: 'run_command', args: { command: 'pwd' } }]);
  assert.ok(activity.includes('call-b:failed'), activity.join(','));
  const told = result.transcript.find((message) => message.role === 'tool' && message.toolCallId === 'call-b');
  assert.match(told?.content ?? '', /reached its output limit of 8192 tokens while it was still writing this run_command call/);
  assert.match(told?.content ?? '', /"append": true/);
  assert.equal(result.reason, 'finished');
});

test('unreadable arguments with no output limit involved are still reported as unreadable', async () => {
  const f = fixture([
    { content: '', toolCalls: [{ ...call, function: { ...call.function, arguments: '{"command": pwd}' } }], finishReason: 'tool_calls' },
    { content: 'Done.', toolCalls: [] },
  ]);
  const result = await runToolLoop({
    provider: f.provider,
    toolRuntime: f.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  const told = result.transcript.find((message) => message.role === 'tool');
  assert.match(told?.content ?? '', /could not read the arguments for run_command/);
  assert.equal(f.calls.length, 0);
});

/** A workspace with write_file and file_info that remembers what was written. */
function workspaceFiles(existing: Record<string, string> = {}) {
  const disk: Record<string, string> = { ...existing };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const offered = (name: string) => ({
    serverId: 'antimatter',
    serverName: 'Antimatter tools',
    tool: { name, description: name, inputSchema: { type: 'object', properties: {} }, enabled: true },
  });
  const runtime: ToolRuntime = {
    enabledTools: () => [offered('write_file'), offered('file_info')],
    async callTool(_server, name, args) {
      calls.push({ name, args });
      // The real tools resolve paths against the workspace, so ./a and a are one file.
      const path = String(args.path).replace(/^\.\//, '');
      if (name === 'file_info') {
        return path in disk
          ? { ok: true, text: `path: ${path}\ntype: file` }
          : { ok: false, text: `ENOENT: no such file or directory, stat '/work/${path}'` };
      }
      if (name === 'read_file') {
        const from = Number(args.start_line ?? 1);
        const lines = (disk[path] ?? '').split('\n').slice(from - 1, Number(args.end_line ?? 1e9));
        return { ok: true, text: lines.map((line, index) => `${from + index}\t${line}`).join('\n') };
      }
      const content = String(args.content);
      disk[path] = args.append === true ? `${disk[path] ?? ''}${content}` : content;
      return { ok: true, text: `Wrote ${content.length} characters to ${path}.` };
    },
  };
  return { disk, calls, runtime };
}

const cutWrite = (raw: string) => ({
  id: 'w1',
  type: 'function' as const,
  function: { name: 'antimatter__write_file', arguments: raw },
});

const replies = (raw: string) => {
  const sent: ChatRequest[] = [];
  const results: StreamResult[] = [
    { content: '', toolCalls: [cutWrite(raw)], finishReason: 'length' },
    { content: 'Carrying on.', toolCalls: [] },
  ];
  const provider: StreamingProvider = {
    async stream(next) {
      sent.push(next);
      return results.shift()!;
    },
  };
  return { provider, sent };
};

const toldAbout = (transcript: Array<{ role: string; toolCallId?: string; content?: string | null }>) =>
  transcript.find((message) => message.role === 'tool' && message.toolCallId === 'w1')?.content ?? '';

test('a write cut off by the output limit keeps what arrived, and says where to carry on', async () => {
  const files = workspaceFiles();
  const model = replies('{"path":"gimp_clone.py","content":"import tkinter as tk\\nfrom PIL import Image\\nclass Ed');
  const activity: Array<{ status: string; args: string }> = [];
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: (event) => activity.push({ status: event.status, args: event.args }),
    requestApproval: async () => true,
  });

  assert.equal(files.disk['gimp_clone.py'], 'import tkinter as tk\nfrom PIL import Image\n');
  // Checked that nothing was there to overwrite, then wrote.
  assert.deepEqual(files.calls.map((call) => call.name), ['file_info', 'write_file']);
  assert.deepEqual(files.calls[1].args, { path: 'gimp_clone.py', content: 'import tkinter as tk\nfrom PIL import Image\n' });
  assert.equal(activity.at(-1)?.status, 'done');
  assert.match(activity.at(-1)?.args ?? '', /"path": "gimp_clone\.py"/);

  const told = toldAbout(result.transcript);
  assert.match(told, /reached the reply's output limit of 8192 tokens, and its content was cut off/);
  assert.match(told, /the first 2 lines are now in gimp_clone\.py/);
  assert.match(told, /they are already written:\n```\n1\timport tkinter as tk\n2\tfrom PIL import Image\n```/);
  assert.match(told, /"append": true/);
  assert.equal(result.reason, 'finished');
});

test('a cut-off write is not put over a file that exists unless it said it appends', async () => {
  const files = workspaceFiles({ 'gimp_clone.py': 'part one\n' });
  const model = replies('{"path":"gimp_clone.py","content":"part two\\nmore\\npar');
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(files.disk['gimp_clone.py'], 'part one\n');
  // It looked at how the file begins, found this did not begin that way, and left it alone.
  assert.deepEqual(files.calls.map((call) => call.name), ['file_info', 'read_file']);
  const told = toldAbout(result.transcript);
  assert.match(told, /arguments were cut off and nothing ran/);
  assert.match(told, /To replace a file that already exists, send its first part without "append"/);
});

test('a cut-off write that begins the way the file does replaces it', async () => {
  // The model starting its editor over from the top, as qwen3-coder-next-80b did twice.
  const files = workspaceFiles({ 'editor.py': '#!/usr/bin/env python3\n"""Image editor."""\nimport os\nold()\n' });
  const raw = JSON.stringify({ path: 'editor.py', content: '#!/usr/bin/env python3\n"""Image editor."""\nimport tkinter as tk\nclass Editor:\n' });
  const model = replies(raw.slice(0, raw.indexOf('class') + 5));
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(files.disk['editor.py'], '#!/usr/bin/env python3\n"""Image editor."""\nimport tkinter as tk\n');
  const write = files.calls.find((call) => call.name === 'write_file');
  assert.equal(write?.args.append, undefined);
  assert.match(toldAbout(result.transcript), /the first 3 lines are now in editor\.py, in place of what it held before/);
});

test('a cut-off write whose content came before its path is explained, and taught the order', async () => {
  // What qwen3-coder-next-80b sent on its third try at a GIMP clone.
  const files = workspaceFiles();
  const model = replies('{"content":"#!/usr/bin/env python3\nimport tkinter as tk\nfrom PIL import Ima');
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.deepEqual(files.calls, []);
  const told = toldAbout(result.transcript);
  assert.match(told, /arguments were cut off and nothing ran/);
  assert.match(told, /Give "path" and "append" before "content", so that a call which is cut off can still be saved/);
});

test('a cut-off part that said it appends is appended', async () => {
  const files = workspaceFiles({ 'gimp_clone.py': 'part one\n' });
  const model = replies('{"path":"gimp_clone.py","append":true,"content":"part two\\nmore\\npar');
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(files.disk['gimp_clone.py'], 'part one\npart two\nmore\n');
  assert.deepEqual(files.calls.map((call) => call.name), ['write_file']);
  assert.match(toldAbout(result.transcript), /the first 2 lines were added to the end of gimp_clone\.py/);
});

test('a salvaged write is still put to the person, and a refusal says the call was cut off', async () => {
  const files = workspaceFiles();
  const model = replies('{"path":"gimp_clone.py","content":"import tkinter as tk\\nfrom PIL import Image\\nclass Ed');
  const asked: string[] = [];
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'ask',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async (activity) => {
      asked.push(activity.args);
      return false;
    },
  });

  // The person saw what would be written, and said no.
  assert.equal(asked.length, 1);
  assert.match(asked[0], /"content": "import tkinter as tk\\nfrom PIL import Image\\n"/);
  assert.equal(files.disk['gimp_clone.py'], undefined);
  assert.match(
    toldAbout(result.transcript),
    /^write_file was declined, so nothing ran\. This call had also reached the reply's output limit of 8192 tokens, and its content was cut off after 2 lines, so nothing of it was written\./
  );
});

test('the part appended after a cut does not repeat where the file stopped', async () => {
  const files = workspaceFiles();
  const results: StreamResult[] = [
    {
      content: '',
      toolCalls: [cutWrite('{"path":"editor.py","content":"class Editor:\\n    def draw(self):\\n        if self.tool == \\"line\\":\\n            self.pre')],
      finishReason: 'length',
    },
    {
      content: '',
      toolCalls: [
        {
          id: 'w2',
          type: 'function',
          function: {
            name: 'antimatter__write_file',
            // Starts again from the two lines it was shown.
            arguments: JSON.stringify({
              path: './editor.py',
              content: '    def draw(self):\n        if self.tool == "line":\n            self.preview()\n',
              append: true,
            }),
          },
        },
      ],
    },
    { content: 'Done.', toolCalls: [] },
  ];
  const provider: StreamingProvider = { stream: async () => results.shift()! };
  const result = await runToolLoop({
    provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(files.disk['editor.py'], 'class Editor:\n    def draw(self):\n        if self.tool == "line":\n            self.preview()\n');
  const appended = files.calls.find((call) => call.args.append === true);
  assert.equal(appended?.args.content, '            self.preview()\n');
  const told = result.transcript.find((message) => message.role === 'tool' && message.toolCallId === 'w2')?.content ?? '';
  assert.match(told, /\(Its first 2 lines repeated the end of the file, so Antimatter left them out\.\)$/);
});

test('an append that was not preceded by a cut is written as asked', async () => {
  const files = workspaceFiles({ 'notes.md': '- one\n- two\n' });
  const results: StreamResult[] = [
    {
      content: '',
      toolCalls: [{ id: 'w1', type: 'function', function: { name: 'antimatter__write_file', arguments: JSON.stringify({ path: 'notes.md', append: true, content: '- one\n- two\n' }) } }],
    },
    { content: 'Done.', toolCalls: [] },
  ];
  const provider: StreamingProvider = { stream: async () => results.shift()! };
  await runToolLoop({
    provider,
    toolRuntime: files.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });
  assert.equal(files.disk['notes.md'], '- one\n- two\n- one\n- two\n');
});

test('a cut-off part of a file the turn was continuing is added to it, though its flag never arrived', async () => {
  const files = workspaceFiles();
  const first = JSON.stringify({ path: 'editor.py', content: 'import tkinter as tk\nclass Editor:\n    def undo(self):\n        pass\n' });
  // The next part, written path-content-append as qwen3-coder-next-80b writes it, cut off in its content.
  const second = JSON.stringify({ path: 'editor.py', content: '    def redo(self):\n        if self.redo_stack:\n            self.apply()\n', append: true });
  const results: StreamResult[] = [
    { content: '', toolCalls: [cutWrite(first.slice(0, first.indexOf('pass')))], finishReason: 'length' },
    {
      content: '',
      toolCalls: [{ ...cutWrite(second.slice(0, second.indexOf('self.apply') + 4)), id: 'w2' }],
      finishReason: 'length',
    },
    { content: 'Done.', toolCalls: [] },
  ];
  const provider: StreamingProvider = { stream: async () => results.shift()! };
  const result = await runToolLoop({
    provider,
    toolRuntime: files.runtime,
    request: { ...request, maxTokens: 8192 },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  assert.equal(
    files.disk['editor.py'],
    'import tkinter as tk\nclass Editor:\n    def undo(self):\n    def redo(self):\n        if self.redo_stack:\n'
  );
  const writes = files.calls.filter((call) => call.name === 'write_file');
  assert.deepEqual(writes.map((call) => call.args.append), [undefined, true]);
  const told = result.transcript.find((message) => message.role === 'tool' && message.toolCallId === 'w2')?.content ?? '';
  assert.match(told, /the first 2 lines were added to the end of editor\.py/);
});

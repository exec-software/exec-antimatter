import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { AccessMode, ChatRequest, StreamResult, ToolCall } from '../src/api/types';
import * as delegation from '../src/main/agents/delegation';
import * as profiles from '../src/main/agents/profiles';
import * as registry from '../src/main/agents/registry';
import * as runner from '../src/main/agents/runner';
import * as tasks from '../src/main/agents/tasks';
import * as carbon from '../src/main/carbon';
import { runToolLoop, type StreamingProvider, type ToolActivity, type ToolRuntime } from '../src/main/toolLoop';

const tool = (name: string) => ({
  serverId: 'antimatter',
  serverName: 'Antimatter tools',
  tool: { name, description: name, inputSchema: { type: 'object', properties: {} }, enabled: true },
});

const call = (id: string, name: string, args: Record<string, unknown>): ToolCall => ({
  id,
  type: 'function',
  function: { name: `antimatter__${name}`, arguments: JSON.stringify(args) },
});

interface Setup {
  workspace: string;
  /** What the subagent's own tools were asked to do. */
  ran: string[];
  /** What the subagent's model was sent, request by request. */
  requests: ChatRequest[];
}

/**
 * A world with the starter agents, a subagent model that follows a script, and tools that only
 * record what they were asked. Nothing touches the real home directory or an MCP server.
 */
function world(t: { after(fn: () => unknown): void }, script: (request: ChatRequest, signal?: AbortSignal) => Promise<StreamResult>): Setup {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-delegation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  registry.useRoot(join(root, 'agents'));
  registry.ensureSeeded();
  profiles.useRoot(join(root, 'profiles'));
  tasks.useConfigPath(join(root, 'tasks.json'));
  carbon.useRoot(join(root, 'carbons'));

  const setup: Setup = { workspace: join(root, 'work'), ran: [], requests: [] };
  const provider: StreamingProvider = {
    async stream(request, callback, _alive, signal) {
      setup.requests.push(request);
      const result = await script(request, signal);
      if (result.content) callback({ id: 'chunk', content: result.content });
      return result;
    },
  };
  runner.configure({
    resolveProvider: () => ({ provider, providerId: 'sub', model: 'sub-model', maxOutputTokens: 1000, budgetTokens: 100_000, sourceName: 'Sub' }),
    defaultWorkspace: () => setup.workspace,
    defaultWorkspaceConfirmed: () => true,
    onActivity: () => undefined,
    onContent: () => undefined,
    onChange: () => undefined,
    onResult: () => undefined,
    createRuntime: async () => ({
      enabledTools: () => [tool('read_file'), tool('write_file'), tool('run_command')],
      async callTool(_server, name, args) {
        setup.ran.push(`${name} ${JSON.stringify(args)}`);
        return { ok: true, text: `${name} ok` };
      },
      shutdown: async () => undefined,
    }),
  });
  return setup;
}

/** The subagent writes one file and then reports. */
const writesThenReports = async (request: ChatRequest): Promise<StreamResult> =>
  request.messages.some((message) => message.role === 'tool')
    ? { content: 'Wrote notes.md.', toolCalls: [] }
    : { content: '', toolCalls: [call('w1', 'write_file', { path: 'notes.md', content: 'hi' })] };

/** The chat side: whatever the conversation would do with approvals and transcript events. */
function conversation(setup: Setup, mode: AccessMode, approve = true) {
  const asked: ToolActivity[] = [];
  const reported: ToolActivity[] = [];
  const context: delegation.DelegationContext = {
    messageId: 'reply-1',
    threadId: 'thread-1',
    workspace: setup.workspace,
    workspaceConfirmed: true,
    mode,
    requestApproval: async (activity) => {
      asked.push(activity);
      return approve;
    },
    report: (activity) => reported.push(activity),
  };
  const chatTools: ToolRuntime = {
    enabledTools: () => [tool('read_file')],
    callTool: async () => ({ ok: true, text: 'chat tool' }),
  };
  return { asked, reported, runtime: delegation.withAgents(chatTools, context) };
}

const running = (args: Record<string, unknown>): ToolActivity => ({
  runId: 'reply-1',
  callId: 'c1',
  activityId: '0:0:c1',
  serverId: delegation.SERVER_ID,
  serverName: delegation.SERVER_NAME,
  toolName: delegation.TOOL_NAME,
  tier: 'read',
  args: JSON.stringify(args),
  status: 'running',
});

test('the conversation is offered run_agent, listing the agents it can reach', (t) => {
  const setup = world(t, writesThenReports);
  const { runtime } = conversation(setup, 'full');
  const offered = runtime.enabledTools();
  const entry = offered.find((candidate) => candidate.tool.name === 'run_agent');
  assert.ok(entry, offered.map((candidate) => candidate.tool.name).join(','));
  assert.equal(entry.serverId, delegation.SERVER_ID);
  assert.ok(offered.some((candidate) => candidate.tool.name === 'read_file'), 'its own tools are still there');

  const schema = entry.tool.inputSchema as { properties: { agent: { enum: string[] } }; required: string[] };
  assert.ok(schema.properties.agent.enum.includes('test-writer'));
  assert.deepEqual(schema.required, ['agent', 'task']);
  assert.match(entry.tool.description, /- shell-runner: .*\(tools: run_command, read_file, list_directory; 8 rounds\)/);

  // Only the conversation's calls to run_agent run at once; its other tools keep their order.
  assert.equal(runtime.parallelSafe?.(delegation.SERVER_ID, 'run_agent'), true);
  assert.equal(runtime.parallelSafe?.('antimatter', 'read_file'), false);
});

test('with no agents installed there is nothing to offer', (t) => {
  const setup = world(t, writesThenReports);
  for (const agent of registry.list()) registry.remove(agent.id);
  const { runtime } = conversation(setup, 'full');
  assert.deepEqual(runtime.enabledTools().map((entry) => entry.tool.name), ['read_file']);
});

test('run_agent runs the agent now, files it under the turn, and returns its report', async (t) => {
  const setup = world(t, writesThenReports);
  const chat = conversation(setup, 'full');
  const args = { agent: 'test-writer', task: 'Write notes.md saying hi.', title: 'Write the notes' };

  const result = await chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', args, { activity: running(args) });

  assert.equal(result.ok, true);
  assert.match(result.text, /^Test writer finished \(2 round\(s\), 1 tool call\(s\)\)\.\n\nWrote notes\.md\.$/);
  assert.deepEqual(setup.ran, ['write_file {"path":"notes.md","content":"hi"}']);
  // It saw only the brief it was given, under its own standing prompt.
  assert.match(setup.requests[0].messages[1].content ?? '', /## Task: Write the notes\n\nWrite notes\.md saying hi\.$/);

  const [task] = tasks.list();
  assert.equal(task.source, 'chat');
  assert.deepEqual(task.parent, { threadId: 'thread-1', messageId: 'reply-1' });
  assert.equal(task.state, 'done');
  assert.equal(task.workspace, setup.workspace);

  // The conversation hears which task its call became, before the run finishes.
  assert.deepEqual(chat.reported[0].subagent, { taskId: task.id, agentId: 'test-writer', agentName: 'Test writer', title: 'Write the notes' });
  assert.equal(chat.reported[0].activityId, '0:0:c1');
  assert.equal(chat.asked.length, 0, 'full access asks nobody');
});

test('under "ask", the agent asks the conversation, and the conversation sees how it went', async (t) => {
  const setup = world(t, writesThenReports);
  const chat = conversation(setup, 'ask');
  const args = { agent: 'test-writer', task: 'Write notes.md.' };

  const result = await chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', args, { activity: running(args) });
  assert.equal(result.ok, true);

  const [task] = tasks.list();
  assert.equal(chat.asked.length, 1);
  const question = chat.asked[0];
  assert.equal(question.toolName, 'write_file');
  assert.equal(question.awaitingApproval, true);
  assert.equal(question.serverName, 'Test writer · Antimatter tools');
  // Occurrence ids repeat across runs, so the conversation gets one that cannot collide.
  assert.equal(question.activityId, `${task.id}:0:0:w1`);
  assert.ok(question.approvalId?.startsWith(`${task.id}:`));

  const settled = chat.reported.filter((activity) => activity.activityId === question.activityId);
  assert.deepEqual(settled.map((activity) => activity.status), ['running', 'done']);
  assert.deepEqual(setup.ran, ['write_file {"path":"notes.md","content":"hi"}']);
  // Its other calls stay in its own transcript: only the subagent marker reached the conversation.
  assert.equal(chat.reported.length, 3);
});

test('a refusal in the conversation is a refusal for the agent', async (t) => {
  const setup = world(t, writesThenReports);
  const chat = conversation(setup, 'ask', false);
  const args = { agent: 'test-writer', task: 'Write notes.md.' };
  await chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', args, { activity: running(args) });
  assert.equal(chat.asked.length, 1);
  assert.deepEqual(setup.ran, []);
  assert.equal(chat.reported.at(-1)?.status, 'denied');
});

test('a read-only conversation lends its agents nothing more', async (t) => {
  const setup = world(t, writesThenReports);
  const chat = conversation(setup, 'read');
  const args = { agent: 'test-writer', task: 'Write notes.md.' };
  await chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', args, { activity: running(args) });
  // Refused outright, without a question nobody could say yes to.
  assert.deepEqual(setup.ran, []);
  assert.equal(chat.asked.length, 0);
  assert.equal(delegation.narrower('full', 'read'), 'read');
  assert.equal(delegation.narrower('read', 'full'), 'read');
  assert.equal(delegation.narrower('full', 'ask'), 'ask');
});

test('an agent that does not exist, or a missing brief, starts nothing', async (t) => {
  const setup = world(t, writesThenReports);
  const chat = conversation(setup, 'full');
  const missing = await chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', { agent: 'gimp-builder', task: 'Build GIMP.' });
  assert.equal(missing.ok, false);
  assert.equal(missing.attempted, false);
  assert.match(missing.text, /no agent named "gimp-builder"\. Installed agents: .*shell-runner/);

  const empty = await chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', { agent: 'shell-runner', task: '  ' });
  assert.equal(empty.ok, false);
  assert.deepEqual(tasks.list(), []);
  assert.equal(setup.requests.length, 0);
});

test('stopping the conversation stops its agent, and records a cancellation', async (t) => {
  const setup = world(t, (_request, signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('the turn was stopped')), { once: true });
  }));
  const chat = conversation(setup, 'full');
  const controller = new AbortController();
  const args = { agent: 'shell-runner', task: 'Run the tests.' };
  const pending = chat.runtime.callTool(delegation.SERVER_ID, 'run_agent', args, { signal: controller.signal, activity: running(args) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  controller.abort();

  const result = await pending;
  assert.equal(result.ok, false);
  assert.match(result.text, /^Shell runner stopped: /);
  assert.equal(tasks.list()[0].state, 'cancelled');
});

test('the calls a reply asks for together start together', async (t) => {
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const runtime: ToolRuntime = {
    enabledTools: () => [{ serverId: 'agents', serverName: 'Agents', tool: { name: 'run_agent', description: '', inputSchema: {}, enabled: true } }, tool('read_file')],
    async callTool(_server, name, args) {
      started.push(`${name}:${String(args.agent ?? args.path)}`);
      if (name === 'run_agent') {
        if (started.filter((entry) => entry.startsWith('run_agent')).length === 2) release();
        await gate;
      }
      return { ok: true, text: `${name} ${String(args.agent ?? args.path)} done` };
    },
    parallelSafe: (server) => server === 'agents',
  };
  const replies: StreamResult[] = [
    {
      content: '',
      toolCalls: [
        { id: 'a', type: 'function', function: { name: 'agents__run_agent', arguments: '{"agent":"explorer","task":"x"}' } },
        { id: 'r', type: 'function', function: { name: 'antimatter__read_file', arguments: '{"path":"README.md"}' } },
        { id: 'b', type: 'function', function: { name: 'agents__run_agent', arguments: '{"agent":"researcher","task":"y"}' } },
      ],
    },
    { content: 'Both reported.', toolCalls: [] },
  ];
  const provider: StreamingProvider = { stream: async () => replies.shift()! };

  const result = await runToolLoop({
    provider,
    toolRuntime: runtime,
    request: { messages: [{ id: 'u', role: 'user', content: 'go' }], model: 'm', providerId: 'p', useTools: true },
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => true,
  });

  // Had they run one after the other, the first would still be waiting for the second to start.
  assert.deepEqual(started.slice(0, 2), ['run_agent:explorer', 'run_agent:researcher']);
  assert.equal(result.reason, 'finished');
  // Results are recorded in the order the calls were made, whatever order they finished in.
  const results = result.transcript.filter((message) => message.role === 'tool').map((message) => message.toolCallId);
  assert.deepEqual(results, ['a', 'r', 'b']);
});

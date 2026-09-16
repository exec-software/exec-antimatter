import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ChatRequest } from '../src/api/types';
import * as registry from '../src/main/agents/registry';
import * as router from '../src/main/agents/router';
import type { AgentDefinition } from '../src/main/agents/types';
import type { StreamingProvider } from '../src/main/toolLoop';

const scratch = (t: { after(fn: () => unknown): void }) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-router-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  registry.useRoot(root);
  registry.ensureSeeded();
  return root;
};

/** A model that answers every routing question with the same reply, and remembers what it was asked. */
function answering(reply: string | Error) {
  const asked: ChatRequest[] = [];
  const provider: StreamingProvider = {
    async stream(request) {
      asked.push(request);
      if (reply instanceof Error) throw reply;
      return { content: reply, toolCalls: [] };
    },
  };
  return { deps: { provider, providerId: 'test', model: 'test' }, asked };
}

const GIMP = 'Implement a GIMP clone in any language except web.  Run the final EXE for validation.';

test('a chat turn no agent covers stays in the chat, with the reason', async (t) => {
  scratch(t);
  const model = answering('{"needs": ["edit", "run"], "agent": "none", "title": "GIMP clone", "why": "No agent builds applications."}');
  const decision = await router.delegate(GIMP, model.deps);
  assert.deepEqual(decision, { kind: 'chat', why: 'No agent builds applications.' });
});

test('a bare "none" is an answer, not a malformed reply', async (t) => {
  scratch(t);
  for (const reply of ['none', '"none"', 'None.']) {
    const decision = await router.delegate('Can we add right-click auto-correct to the chat?', answering(reply).deps);
    assert.deepEqual(decision, { kind: 'chat', why: 'no agent fits' }, reply);
  }
});

test('an agent that cannot write is never handed work that has to write, whatever the model says', async (t) => {
  scratch(t);
  // This is the reply that sent a GIMP clone to the Shell runner: three tools, none of which
  // writes, eight rounds, and a description that says "builds".
  const model = answering('{"needs": ["edit", "run"], "agent": "shell-runner", "title": "Build GIMP clone", "why": "It builds and runs."}');
  const decision = await router.delegate(GIMP, model.deps);
  assert.equal(decision.kind, 'chat');
  assert.match(decision.kind === 'chat' ? decision.why : '', /Shell runner, which cannot edit files/);
});

test('a job that needs commands does not go to an agent that cannot run them', async (t) => {
  scratch(t);
  const model = answering('{"needs": ["edit", "run"], "agent": "test-writer", "why": "It repairs tests."}');
  const decision = await router.delegate('Fix the failing test in test/tool-loop.test.ts', model.deps);
  assert.equal(decision.kind, 'chat');
  assert.match(decision.kind === 'chat' ? decision.why : '', /Test writer, which cannot run commands/);
});

test('an agent that can do the job gets it', async (t) => {
  scratch(t);
  const model = answering('```json\n{"needs": ["run"], "agent": "shell-runner", "title": "Run the tests", "why": "Running only."}\n```');
  const decision = await router.delegate('Run the test suite and tell me what fails.', model.deps);
  assert.deepEqual(decision, {
    kind: 'agent',
    routed: { agentId: 'shell-runner', agentName: 'Shell runner', title: 'Run the tests', why: 'Running only.', guessed: false },
  });
});

test('needs the router invents are ignored rather than trusted', async (t) => {
  scratch(t);
  // Models add their own words — "read", "research", "image". Only edit and run mean anything.
  const model = answering('{"needs": ["read", "research", "explore"], "agent": "explorer", "why": "Orientation."}');
  const decision = await router.delegate('Take a look around the code and get familiar.', model.deps);
  assert.equal(decision.kind, 'agent');
});

test('every way of not getting a clear answer keeps the turn in the chat', async (t) => {
  scratch(t);
  const cases: [string | Error, RegExp][] = [
    [new Error('connect ECONNREFUSED'), /could not be asked.*ECONNREFUSED/],
    ['I think the shell runner would be best here.', /did not answer in JSON/],
    ['{"agent": "gimp-builder", "why": "Builds GIMP."}', /"gimp-builder", which is not an installed agent/],
    ['{"needs": [], "why": "Unclear."}', /Unclear/],
  ];
  for (const [reply, why] of cases) {
    const decision = await router.delegate(GIMP, answering(reply).deps);
    assert.equal(decision.kind, 'chat', String(reply));
    // Never the word-overlap guess: a guess is good enough to rank a list, not to take a turn.
    assert.match(decision.kind === 'chat' ? decision.why : '', why);
  }
});

test('a reply one brace short still parses', async (t) => {
  scratch(t);
  const model = answering('{"needs": ["run"], "agent": "security-scanner", "title": "Audit", "why": "Scanning."');
  const decision = await router.delegate('Run npm audit and a secret scan over this repo.', model.deps);
  assert.equal(decision.kind === 'agent' ? decision.routed.agentId : decision.why, 'security-scanner');
});

test('the router is shown what each agent can do, and that it may say none', async (t) => {
  scratch(t);
  const model = answering('none');
  await router.delegate(GIMP, model.deps);
  const system = model.asked[0].messages[0].content ?? '';

  assert.match(system, /- shell-runner: .*\(tools: run_command, read_file, list_directory; 8 rounds\)/);
  assert.match(system, /- researcher: .*; read-only\)/);
  assert.match(system, /"agent": "<id from the list, or none>"/);
  assert.equal(model.asked[0].useTools, false);
  assert.equal(model.asked[0].messages[1].content, GIMP);
});

test('the Agents panel still always gets an agent', async (t) => {
  scratch(t);
  // Somebody pressed "route" there because they want an agent, so "none" falls back to the scorer.
  const routed = await router.route('Run the test suite', answering('none').deps);
  assert.ok(routed, 'the panel must get an agent');
  assert.equal(routed.guessed, true);

  const chosen = await router.route('Run the test suite', answering('{"agent": "shell-runner", "why": "Runs things."}').deps);
  assert.equal(chosen?.agentId, 'shell-runner');
  assert.equal(chosen?.guessed, false);
});

test('only full access counts as able to change anything, because nobody approves a background run', () => {
  const agent = (access: AgentDefinition['access'], tools: string[]): AgentDefinition => ({
    id: 'a',
    name: 'A',
    description: '',
    tags: [],
    provider: null,
    model: null,
    tools,
    maxRounds: 8,
    access,
    prompt: '',
    path: '',
    builtin: false,
  });

  assert.equal(router.canDo(agent('full', ['write_file']), 'edit'), true);
  assert.equal(router.canDo(agent('full', ['write_file']), 'run'), false);
  assert.equal(router.canDo(agent('ask', ['write_file', 'run_command']), 'edit'), false);
  assert.equal(router.canDo(agent('read', []), 'run'), false);
  // An empty allowlist is every tool the policy allows.
  assert.equal(router.canDo(agent('full', []), 'edit'), true);
  assert.equal(router.canDo(agent('full', []), 'run'), true);
  // Generating an image or a recording is not an edit. The router is told not to count it, so an
  // audio producer without write_file can still read something aloud — but never take code work.
  assert.equal(router.canDo(agent('full', ['audio_tts', 'read_file']), 'edit'), false);
});

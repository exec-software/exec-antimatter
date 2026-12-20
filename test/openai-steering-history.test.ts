import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenAICompatibleProvider } from '../src/api/providers/openai';
import type { ChatRequest, ProviderConfig } from '../src/api/types';

const source: ProviderConfig = { id: 'local-qwen', name: 'Local model', kind: 'llama-cpp',
  baseUrl: 'http://local.invalid/v1', apiKey: '', supportsStreaming: true,
  models: [{ id: 'qwen4-35b-a3b-q4', name: 'Qwen4' }] };
const turn: ChatRequest = { providerId: source.id, model: source.models[0].id, messages: [], requestId: 'first' };
const refusal = 'After the optional system message, conversation roles must alternate user and assistant roles except for tool calls and results.';
type Wire = { role: string; content: string; tool_calls?: unknown[]; tool_call_id?: string };
type Body = { model: string; messages: Wire[]; stream?: boolean };
const result = (stream = false) => stream
  ? new Response('data: {"choices":[{"delta":{"content":"ready"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
  : Response.json({ choices: [{ message: { content: 'ready' } }] });
const toolPair = (index: number): ChatRequest['messages'] => [
  { id: `a${index}`, role: 'assistant', content: `Old task step ${index}.`, toolCalls: [{ id: `call${index}`,
    type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: `old-${index}.ny` }) } }] },
  { id: `t${index}`, role: 'tool', toolCallId: `call${index}`, name: 'read_file', content: `Old task evidence ${index}.` },
];
const history: ChatRequest['messages'] = [{ id: 'u0', role: 'user', content: 'Implement the original task.' }, ...toolPair(0), ...toolPair(1)];
const guidance = { id: 'steer_0', role: 'user' as const, content: 'Hold on. Stop the old task and inspect the steering bug instead.' };
function needsAlternation(messages: Wire[]): boolean {
  let user = true;
  for (const message of messages) {
    if (message.role !== 'user' && (message.role !== 'assistant' || message.tool_calls?.length)) continue;
    if ((message.role === 'user') !== user) return true;
    user = !user;
  }
  return false;
}
function isBoundary(message: Wire): boolean { return message.content.startsWith('[Antimatter conversation boundary:'); }

test('Qwen chat, resubmitted turns and steering streams preserve tool history and the old wire prefix', async (t) => {
  const fetch = globalThis.fetch; t.after(() => { globalThis.fetch = fetch; });
  const bodies: Body[] = [];
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Body; bodies.push(body); return result(body.stream);
  }) as typeof fetch;
  const provider = new OpenAICompatibleProvider(source);
  await provider.chat({ ...turn, messages: history });
  await provider.chat({ ...turn, requestId: 'resubmitted-after-stop', messages: [...history, guidance] });
  const newer = { id: 'steer_1', role: 'user' as const, content: 'Stop again. Answer only the steering question.' };
  await provider.stream({ ...turn, requestId: 'steering-after-another-tool', messages: [...history, guidance, ...toolPair(2), newer] }, () => {});
  assert.equal(bodies.length, 3);
  assert.deepEqual(bodies[1].messages.slice(0, history.length), bodies[0].messages);
  assert.deepEqual(bodies[2].messages.slice(0, history.length + 1), bodies[1].messages);
  assert.deepEqual(bodies[1].messages.at(-1), { role: 'user', content: guidance.content });
  assert.deepEqual(bodies[2].messages.at(-1), { role: 'user', content: newer.content });
  assert.equal(bodies[2].messages[0].content, history[0].content);
  assert.deepEqual(bodies[2].messages.filter(m => m.role === 'tool').map(m => m.tool_call_id), ['call0', 'call1', 'call2']);
  assert.equal(bodies.some(body => body.messages.some(isBoundary)), false);
});

test('plain assistant continuations are not moved backward across a tool batch', async (t) => {
  const fetch = globalThis.fetch; t.after(() => { globalThis.fetch = fetch; });
  let posted!: Body;
  globalThis.fetch = (async (_url, init) => { posted = JSON.parse(String(init?.body)); return result(); }) as typeof fetch;
  await new OpenAICompatibleProvider(source).chat({ ...turn, messages: [history[0],
    { id: 'plan', role: 'assistant', content: 'Before the tool.' }, ...toolPair(0),
    { id: 'after', role: 'assistant', content: 'After the tool.' }, guidance] });
  assert.deepEqual(posted.messages.map(m => m.content), [history[0].content, 'Before the tool.',
    'Old task step 0.', 'Old task evidence 0.', 'After the tool.', guidance.content]);
});

test('a verified strict local refusal inserts boundaries in place and caches only that endpoint/model', async (t) => {
  const fetch = globalThis.fetch; t.after(() => { globalThis.fetch = fetch; });
  const bodies: Array<{ url: string; body: Body }> = [];
  let endpoint = source.baseUrl;
  globalThis.fetch = (async (url, init) => {
    const body = JSON.parse(String(init?.body)) as Body; bodies.push({ url: String(url), body });
    if (needsAlternation(body.messages)) return Response.json({ error: { message:
      `\n------------\nWhile executing CallExpression at line 54, column 32 in source:\n...raise_exception(...)\nError: Jinja Exception: ${refusal}` } }, { status: 500 });
    return result(body.stream);
  }) as typeof fetch;
  const provider = new OpenAICompatibleProvider(source, undefined, async () => ({ baseUrl: endpoint, apiKey: '' }));
  const request = { ...turn, messages: [...history, guidance] };
  await provider.stream(request, () => {});
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[1].body.messages.filter(m => !isBoundary(m)), bodies[0].body.messages);
  assert.deepEqual(bodies[1].body.messages.slice(0, history.length), bodies[0].body.messages.slice(0, history.length));
  assert.equal(bodies[1].body.messages.at(-2)?.role, 'assistant');
  assert.equal(bodies[1].body.messages.at(-1)?.content, guidance.content);
  assert.equal(needsAlternation(bodies[1].body.messages), false);
  await provider.chat(request); assert.equal(bodies.length, 3, 'verified template needs no repeated refusal');
  await provider.chat({ ...request, model: 'different-model' }); assert.equal(bodies.length, 5);
  endpoint = 'http://other-local.invalid/v1';
  await provider.chat(request); assert.equal(bodies.length, 7);
  assert.equal(bodies[3].body.messages.some(isBoundary), false, 'model-scoped');
  assert.equal(bodies[5].body.messages.some(isBoundary), false, 'endpoint-scoped');
});

test('strict compatibility preserves assistant text chronology and labels synthetic user boundaries', async (t) => {
  const fetch = globalThis.fetch; t.after(() => { globalThis.fetch = fetch; });
  const bodies: Body[] = [];
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Body; bodies.push(body);
    return needsAlternation(body.messages) ? Response.json({ error: refusal }, { status: 422 }) : result();
  }) as typeof fetch;
  await new OpenAICompatibleProvider(source).chat({ ...turn, messages: [history[0],
    { id: 'plan', role: 'assistant', content: 'Before the tool.' }, ...toolPair(0),
    { id: 'after', role: 'assistant', content: 'After the tool.' }, guidance] });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[1].messages.filter(m => !isBoundary(m)), bodies[0].messages);
  const boundary = bodies[1].messages.find(isBoundary)!;
  assert.equal(boundary.role, 'user'); assert.match(boundary.content, /No new user instruction/);
  assert.equal(needsAlternation(bodies[1].messages), false);
});

test('template fallback is bounded and an unsuccessful repair is not cached', async (t) => {
  const fetch = globalThis.fetch; t.after(() => { globalThis.fetch = fetch; });
  const bodies: Body[] = [];
  globalThis.fetch = (async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body))); return Response.json({ error: { message: refusal } }, { status: 500 });
  }) as typeof fetch;
  const provider = new OpenAICompatibleProvider(source);
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(provider.chat({ ...turn, messages: [...history, guidance] }), /refused/);
  }
  assert.equal(bodies.length, 4);
  assert.equal(bodies[0].messages.some(isBoundary), false); assert.equal(bodies[2].messages.some(isBoundary), false);
});

test('unrelated errors, remote refusals, cancellation and accepted SSE errors never retry as templates', async (t) => {
  const fetch = globalThis.fetch; t.after(() => { globalThis.fetch = fetch; });
  const scenarios = [
    { kind: 'openai' as const, status: 500, message: refusal },
    { kind: undefined, status: 500, message: refusal },
    { kind: 'llama-cpp' as const, status: 401, message: refusal },
    { kind: 'llama-cpp' as const, status: 503, message: refusal },
    { kind: 'llama-cpp' as const, status: 500, message: `The user mentioned: ${refusal}` },
    { kind: 'llama-cpp' as const, status: 500, message: 'model execution failed' },
    { kind: 'llama-cpp' as const, status: 500, message: refusal, cancel: true },
    { kind: 'llama-cpp' as const, status: 200, message: refusal },
  ];
  for (const scenario of scenarios) {
    let calls = 0; const controller = new AbortController();
    globalThis.fetch = (async () => {
      calls++; if (scenario.cancel) controller.abort();
      return scenario.status === 200
        ? new Response(`data: ${JSON.stringify({ error: { message: scenario.message } })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
        : Response.json({ error: { message: scenario.message } }, { status: scenario.status });
    }) as typeof fetch;
    await assert.rejects(new OpenAICompatibleProvider({ ...source, kind: scenario.kind }).stream(
      { ...turn, messages: [...history, guidance] }, () => {}, undefined, controller.signal));
    assert.equal(calls, 1, JSON.stringify(scenario));
  }
});

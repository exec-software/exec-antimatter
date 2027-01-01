import assert from 'node:assert/strict';
import test from 'node:test';
import { hagPreviewSubmissionProblem } from '../renderer/src/lib/hagPreview';
import { conversationRequestMessages } from '../renderer/src/lib/requestMessages';
import type { Message as VisibleMessage } from '../renderer/src/types';
import {
  HAG_MODEL_ID, HAG_PREVIEW_SYSTEM, HAG_SOURCE_ID, LAGUNA_HAG_MODEL_ID, LAGUNA_HAG_SOURCE_ID,
  hagPreviewPolicy, hagPreviewPromptBound, isHagTextPreview, prepareHagPreview,
} from '../src/api/hag';
import { OpenAICompatibleProvider } from '../src/api/providers/openai';
import type { ChatRequest, Message, ProviderConfig } from '../src/api/types';
import { fitHagPreview } from '../src/main/hagPreviewContext';

// Keep these independent of the policy constants: the launcher and server use these exact IDs.
const source: ProviderConfig = {
  id: 'mimic-laguna-hag-human', name: 'Laguna S 2.1 · Mimic', kind: 'openai-compatible',
  protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:16769/v1', apiKey: '', supportsStreaming: true,
  models: [{ id: 'laguna-s-2.1-hag-test', name: 'Laguna S 2.1', maxEvaluatedTokens: 512 }],
};
const user: VisibleMessage = { id: 'u', role: 'user', content: 'Say OK.' };
const request: ChatRequest = {
  providerId: source.id, model: source.models[0].id, useTools: false,
  messages: conversationRequestMessages([], user),
};

test('only the two preview source IDs opt in; bundled Qwen keeps its separate prompt and byte limit', () => {
  assert.equal(LAGUNA_HAG_SOURCE_ID, source.id);
  assert.equal(LAGUNA_HAG_MODEL_ID, request.model);
  assert.equal(isHagTextPreview(source.id), true);
  assert.equal(isHagTextPreview(HAG_SOURCE_ID), true);
  for (const id of [undefined, '', 'mimic-laguna', request.model, source.id + '-copy']) {
    assert.equal(isHagTextPreview(id), false);
  }
  const qwen = prepareHagPreview({ ...request, providerId: HAG_SOURCE_ID, model: HAG_MODEL_ID, useTools: true },
    request.messages);
  assert.equal(qwen.messages[0].content, HAG_PREVIEW_SYSTEM);
  assert.equal(qwen.useTools, false);
  assert.equal(hagPreviewPolicy(HAG_SOURCE_ID).positions, 1024);
  assert.equal(fitHagPreview(qwen, qwen.messages).estimatedTokens, hagPreviewPromptBound(qwen.messages));
  assert.throws(() => prepareHagPreview({ ...request, providerId: HAG_SOURCE_ID }, request.messages));
  assert.throws(() => prepareHagPreview({ ...request, model: HAG_MODEL_ID }, request.messages));
});

test('Mimic Laguna sends exactly the text-only HAG stream body from visible v66 history', async (t) => {
  const history: VisibleMessage[] = [
    { id: 'first', role: 'user', content: 'Hello!' },
    { id: 'reply', role: 'assistant', content: 'Hi.', meta: { createdAt: 1 } },
  ];
  assert.equal(hagPreviewSubmissionProblem(source.id, request.model, history, user), undefined);
  const messages = conversationRequestMessages(history, user);
  const preview = prepareHagPreview({ ...request, messages, thinkingLevel: 'high', maxTokens: 2048 }, messages);
  assert.equal(preview.thinkingLevel, 'off');
  assert.equal(preview.useTools, false);
  assert.equal(preview.messages.at(-1)?.userOrigin, 'human');
  const posts = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(input), 'http://127.0.0.1:16769/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      model: 'laguna-s-2.1-hag-test', temperature: 0, max_tokens: 64, stream: true,
      messages: [
        { role: 'system', content: 'Answer briefly.' },
        { role: 'user', content: 'Hello!' }, { role: 'assistant', content: 'Hi.' },
        { role: 'user', content: 'Say OK.' },
      ],
    });
    return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  });
  const reply = await new OpenAICompatibleProvider(source).stream(preview, () => {});
  assert.equal(reply.content, 'OK');
  assert.equal(posts.mock.callCount(), 1);
});

test('Laguna fits the 512th estimated position and refuses the next without compacting history', () => {
  // The fixed system turn costs 9 estimated tokens. 1,395 characters cost 436 + 4;
  // 449 prompt positions + 64 output positions - 1 shared position = 512.
  const messages = [{ ...request.messages[0], content: 'a'.repeat(1395) }];
  const preview = prepareHagPreview({ ...request, messages }, messages);
  const fit = fitHagPreview(preview, preview.messages);
  assert.equal(fit.estimatedTokens, 449);
  assert.equal(fit.budgetTokens, 449);
  assert.equal(fit.messages, preview.messages);
  assert.deepEqual(fit.dropped, []);
  assert.equal(fit.compacted, 0);
  const longer = [preview.messages[0], { ...messages[0], content: messages[0].content + 'a' }];
  assert.throws(() => fitHagPreview(preview, longer), /No history was dropped/);
  assert.equal(longer[1].content.length, 1396);
});

test('Laguna refuses tool opt-in, custom instructions and file history before conversion', () => {
  const file = { ...user, attachments: [{ id: 'f', name: 'note.txt', content: 'notes', size: 5 }] };
  assert.ok(hagPreviewSubmissionProblem(source.id, request.model, [], file));
  assert.ok(hagPreviewSubmissionProblem(source.id, request.model, [file], user));
  assert.equal(hagPreviewSubmissionProblem('mimic-laguna', request.model, [file], user), undefined);
  for (const useTools of [true, undefined]) {
    assert.throws(() => prepareHagPreview({ ...request, useTools }, request.messages));
  }
  const tools = [{ type: 'function' as const, function: { name: 'read_file', description: '', parameters: {} } }];
  assert.throws(() => prepareHagPreview({ ...request, tools }, request.messages));
  for (const turn of [
    { id: 'sys', role: 'system', content: HAG_PREVIEW_SYSTEM },
    { id: 'tool', role: 'tool', content: 'notes', toolCallId: 'call' },
    { id: 'old', role: 'assistant', content: 'Done', meta: { tools: [{ toolName: 'read_file' }] } },
    file,
  ] as Message[]) {
    const history = [turn, ...request.messages];
    assert.throws(() => prepareHagPreview(request, history));
    assert.throws(() => prepareHagPreview({ ...request, messages: history }, request.messages));
  }
});

test('Laguna provider refuses mismatched cards and altered preview requests before network I/O', async (t) => {
  const posts = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [] }));
  const preview = prepareHagPreview(request, request.messages);
  for (const patch of [
    { baseUrl: 'http://127.0.0.1:6769/v1' }, { kind: 'llama-cpp' }, { protocol: 'openai-responses' },
    { models: [{ id: HAG_MODEL_ID, name: 'Qwen' }] },
  ] satisfies Partial<ProviderConfig>[]) {
    await assert.rejects(async () => new OpenAICompatibleProvider({ ...source, ...patch }).stream(preview, () => {}));
  }
  const provider = new OpenAICompatibleProvider(source);
  for (const patch of [
    { providerId: HAG_SOURCE_ID }, { model: HAG_MODEL_ID }, { useTools: true },
    { maxTokens: 65 }, { maxTokens: 0 }, { temperature: 0.1 }, { messages: request.messages },
  ]) {
    await assert.rejects(provider.stream({ ...preview, ...patch }, () => {}));
  }
  assert.equal(posts.mock.callCount(), 0);
});

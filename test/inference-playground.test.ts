import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_PLAYGROUND_PROMPT_BYTES } from '../src/api/inferencePlayground';
import type { ProviderConfig } from '../src/api/types';
import { runInferencePlayground } from '../src/main/inferencePlayground';

const source: ProviderConfig = {
  id: 'local-test',
  name: 'Local test source',
  apiKey: 'mock-playground-api-key',
  baseUrl: 'http://127.0.0.1:7000/v1/',
  models: [{ id: 'example-model', name: 'Example model' }],
  supportsStreaming: true,
  kind: 'openai-compatible',
};

const request = {
  providerId: source.id,
  modelId: source.models[0].id,
  prompt: '  fn example() {\n\t',
  maxTokens: 12,
};

test('the playground sends the literal prompt alone to the configured Chat Completions endpoint', async () => {
  const result = await runInferencePlayground({
    ...request,
    baseUrl: 'https://example.invalid/v1',
    tools: [{ type: 'function' }],
    messages: [{ role: 'system', content: 'Unexpected harness prompt' }],
  }, {
    resolveSource(id) {
      assert.equal(id, source.id);
      return source;
    },
    fetch: async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:7000/v1/chat/completions');
      assert.equal(init?.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(new Headers(init.headers).get('authorization'), `Bearer ${source.apiKey}`);
      assert.deepEqual(JSON.parse(String(init.body)), {
        model: request.modelId,
        messages: [{ role: 'user', content: request.prompt }],
        max_tokens: request.maxTokens,
        stream: false,
      });
      return Response.json({
        model: 'example-revision',
        choices: [{ message: { role: 'assistant', content: '  return 1;\n}\n' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 18, completion_tokens: 15 },
      });
    },
  });
  assert.equal(result.text, '  return 1;\n}\n');
  assert.equal(result.model, 'example-revision');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.promptTokens, 18);
  assert.equal(result.completionTokens, 15);
  assert.ok(result.elapsedMs >= 0);
});

test('refuses unconfigured models, unsupported protocols, remote endpoints, and out-of-range input', async () => {
  const fetch: typeof globalThis.fetch = async () => assert.fail('Validation must happen before fetch.');
  const deps = { resolveSource: () => source, fetch };
  await assert.rejects(runInferencePlayground({ ...request, modelId: 'unconfigured' }, deps), /configured source and model/);
  await assert.rejects(runInferencePlayground(request, { fetch, resolveSource: () => undefined }), /configured source and model/);
  for (const override of [{ protocol: 'openai-responses' as const }, { baseUrl: 'https://example.invalid/v1' }]) {
    await assert.rejects(runInferencePlayground(request, { fetch, resolveSource: () => ({ ...source, ...override }) }), /loopback Chat Completions/);
  }
  const tooManyBytes = 'é'.repeat(Math.floor(MAX_PLAYGROUND_PROMPT_BYTES / 2) + 1);
  for (const prompt of ['', tooManyBytes]) {
    await assert.rejects(runInferencePlayground({ ...request, prompt }, deps), /UTF-8 bytes/);
  }
  await assert.rejects(runInferencePlayground({ ...request, maxTokens: 0 }, deps), /Output limit/);
});

test('redacts provider credentials from endpoint errors', async () => {
  await assert.rejects(runInferencePlayground(request, {
    resolveSource: () => source,
    fetch: async () => Response.json({ error: { message: `Could not use ${source.apiKey}` } }, { status: 400 }),
  }), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /HTTP 400 — Could not use \[redacted\]/);
    assert.doesNotMatch(error.message, /mock-playground-api-key/);
    return true;
  });
});

test('cancels the direct request without invoking the transport again', async () => {
  const controller = new AbortController();
  let calls = 0;
  const completion = runInferencePlayground(request, {
    resolveSource: () => source,
    fetch: async (_url, init) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
    },
  }, controller.signal);
  assert.equal(calls, 1);
  controller.abort();
  await assert.rejects(completion, /run canceled/);
  assert.equal(calls, 1);
});

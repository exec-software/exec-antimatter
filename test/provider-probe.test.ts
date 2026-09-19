import assert from 'node:assert/strict';
import test from 'node:test';

import { probeSource } from '../src/main/probe';

async function withFetch<T>(implementation: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

test('Anthropic discovery uses native headers and normalizes display names and input limits', async () => {
  let url = '';
  let headers = new Headers();
  let redirect: RequestRedirect | undefined;
  const result = await withFetch(
    (async (input, init) => {
      url = String(input);
      headers = new Headers(init?.headers);
      redirect = init?.redirect;
      return Response.json({
        data: [
          {
            id: 'claude-test',
            display_name: 'Claude Test',
            type: 'model',
            max_input_tokens: 200_000,
          },
        ],
        has_more: false,
      });
    }) as typeof fetch,
    () => probeSource('https://api.anthropic.com/v1/', 'anthropic-secret', 'anthropic-messages')
  );

  assert.equal(url, 'https://api.anthropic.com/v1/models');
  assert.equal(headers.get('x-api-key'), 'anthropic-secret');
  assert.equal(headers.get('anthropic-version'), '2023-06-01');
  assert.equal(headers.get('authorization'), null);
  assert.equal(redirect, 'error');
  assert.deepEqual(result.models, [
    {
      id: 'claude-test',
      name: 'Claude Test',
      loaded: undefined,
      contextWindow: 200_000,
      vision: undefined,
    },
  ]);
});

test('legacy and Responses discovery retain Bearer authentication and OpenAI model shape', async () => {
  const seen: Array<{ url: string; authorization: string | null; redirect?: RequestRedirect }> = [];
  const implementation = (async (input, init) => {
    seen.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
      redirect: init?.redirect,
    });
    return Response.json({ data: [{ id: 'gpt-test' }] });
  }) as typeof fetch;

  const [legacy, responses] = await withFetch(implementation, async () => [
    await probeSource('https://gateway.example/v1', 'legacy-key'),
    await probeSource('https://api.openai.com/v1', 'responses-key', 'openai-responses'),
  ]);

  assert.deepEqual(seen, [
    { url: 'https://gateway.example/v1/models', authorization: 'Bearer legacy-key', redirect: 'error' },
    { url: 'https://api.openai.com/v1/models', authorization: 'Bearer responses-key', redirect: 'error' },
  ]);
  assert.equal(legacy.models[0]?.name, 'gpt-test');
  assert.equal(responses.models[0]?.id, 'gpt-test');
});

test('Responses discovery excludes obvious non-conversation products without narrowing legacy catalogs', async () => {
  const catalog = [
    'gpt-5.2',
    'o4-mini',
    'computer-use-preview',
    'gateway-custom-model',
    'text-embedding-3-large',
    'omni-moderation-latest',
    'gpt-image-1',
    'chatgpt-image-latest',
    'dall-e-3',
    'whisper-1',
    'gpt-4o-audio-preview',
    'gpt-4o-mini-transcribe',
    'gpt-4o-mini-tts',
    'gpt-4o-realtime-preview',
    'sora-2',
    'babbage-002',
  ];
  const implementation = (async () => Response.json({ data: catalog.map((id) => ({ id })) })) as typeof fetch;

  const [legacy, responses] = await withFetch(implementation, async () => [
    await probeSource('https://legacy.example/v1', 'key', 'openai-chat'),
    await probeSource('https://api.openai.com/v1', 'key', 'openai-responses'),
  ]);

  assert.deepEqual(legacy.models.map((model) => model.id), catalog, 'legacy gateways retain their existing behavior');
  assert.deepEqual(
    responses.models.map((model) => model.id),
    ['gpt-5.2', 'o4-mini', 'computer-use-preview', 'gateway-custom-model']
  );
});

test('Anthropic discovery follows bounded cursor pagination', async () => {
  const urls: string[] = [];
  const result = await withFetch(
    (async (input) => {
      urls.push(String(input));
      return urls.length === 1
        ? Response.json({
            data: [{ id: 'claude-a', display_name: 'Claude A' }],
            has_more: true,
            last_id: 'claude-a',
          })
        : Response.json({
            data: [{ id: 'claude-b', display_name: 'Claude B' }],
            has_more: false,
          });
    }) as typeof fetch,
    () => probeSource('https://api.anthropic.com/v1', 'key', 'anthropic-messages')
  );

  assert.deepEqual(urls, [
    'https://api.anthropic.com/v1/models',
    'https://api.anthropic.com/v1/models?after_id=claude-a',
  ]);
  assert.deepEqual(result.models.map((model) => model.id), ['claude-a', 'claude-b']);
});

test('an unknown stored protocol fails closed before its credential reaches fetch', async () => {
  let fetched = false;
  const result = await withFetch(
    (async () => {
      fetched = true;
      return Response.json({ data: [] });
    }) as typeof fetch,
    () => probeSource('https://models.example/v1', 'secret', 'future-wire' as never)
  );
  assert.equal(fetched, false);
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /unsupported inference wire protocol/);
});

test('discovery errors redact a stored credential reflected in the HTTP reason phrase', async () => {
  const secret = 'stored-probe-secret';
  const result = await withFetch(
    (async () => new Response(null, { status: 401, statusText: `Denied ${secret}` })) as typeof fetch,
    () => probeSource('https://models.example/v1', secret, 'openai-responses')
  );

  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /401 Denied \[redacted\]/);
  assert.doesNotMatch(result.error ?? '', new RegExp(secret));
});

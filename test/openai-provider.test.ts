import assert from 'node:assert/strict';
import test from 'node:test';

import { ProviderManager } from '../src/api/providers';
import { AnthropicMessagesProvider } from '../src/api/providers/anthropicMessages';
import { OpenAICompatibleProvider } from '../src/api/providers/openai';
import { OpenAIResponsesProvider } from '../src/api/providers/openaiResponses';
import type { ChatRequest, ProviderConfig, ToolCall } from '../src/api/types';

const config: ProviderConfig = {
  id: 'openai-compatible-test',
  name: 'Test source',
  apiKey: 'test-key',
  baseUrl: 'http://inference.test/v1/',
  models: [{ id: 'test-model', name: 'Test model' }],
  supportsStreaming: true,
};

const request: ChatRequest = {
  messages: [{ id: 'user-1', role: 'user', content: 'Use the available tool.' }],
  model: 'test-model',
  providerId: config.id,
  requestId: 'request-1',
};

test('compatible requests refuse credential-bearing redirects', async () => {
  const original = globalThis.fetch;
  let redirect: RequestRedirect | undefined;
  globalThis.fetch = (async (_input, init) => {
    redirect = init?.redirect;
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  }) as typeof fetch;
  try {
    assert.equal(await new OpenAICompatibleProvider(config).chat(request), 'ok');
    assert.equal(redirect, 'error');
  } finally {
    globalThis.fetch = original;
  }
});

const encoder = new TextEncoder();

function chunkedSseResponse(source: string, cuts: number[]): Response {
  const bytes = encoder.encode(source);
  const chunks: Uint8Array[] = [];
  let start = 0;

  for (const end of [...cuts, bytes.length]) {
    chunks.push(bytes.slice(start, end));
    start = end;
  }

  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream; charset=utf-8' } }
  );
}

async function withFetch<T>(response: Response, run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => response) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('assembles fragmented SSE tool calls and flushes an unterminated final frame', async () => {
  const first = JSON.stringify({
    choices: [
      {
        delta: {
          content: 'h\u00e9',
          tool_calls: [
            {
              index: 0,
              id: 'call_shell',
              function: { name: 'run_command', arguments: '{"command":"' },
            },
          ],
        },
      },
    ],
  });
  const second = JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, function: { arguments: 'pwd"}' } }],
        },
      },
    ],
  });
  // The first frame deliberately omits the optional space after `data:`. The second frame has
  // neither a trailing newline nor [DONE], as seen with servers that close immediately at EOF.
  const wire = `data:${first}\n\ndata: ${second}`;
  const splitInsideUtf8Character = encoder.encode(wire.slice(0, wire.indexOf('\u00e9'))).length + 1;
  const response = chunkedSseResponse(wire, [4, 23, splitInsideUtf8Character, wire.length - 5]);
  const streamed: string[] = [];
  let liveness = 0;

  const result = await withFetch(response, () =>
    new OpenAICompatibleProvider(config).stream(
      request,
      ({ content }) => streamed.push(content),
      () => {
        liveness += 1;
      }
    )
  );

  assert.deepEqual(streamed, ['h\u00e9']);
  assert.equal(result.content, 'h\u00e9');
  assert.deepEqual(result.toolCalls, [
    {
      id: 'call_shell',
      type: 'function',
      function: { name: 'run_command', arguments: '{"command":"pwd"}' },
    },
  ] satisfies ToolCall[]);
  assert.equal(liveness, 2);
});

test('propagates an error envelope delivered over a successful SSE response', async () => {
  const response = chunkedSseResponse(
    'event: error\ndata: {"error":{"message":"inference failed","code":"inference_error"}}\n\n',
    []
  );

  await assert.rejects(
    withFetch(response, () => new OpenAICompatibleProvider(config).stream(request, () => undefined)),
    /Test source stream failed: inference failed \(inference_error\)/
  );
});

test('does not accept an entirely malformed SSE response as an empty success', async () => {
  const response = chunkedSseResponse('data: {not-json}\n\ndata: [DONE]\n\n', []);

  await assert.rejects(
    withFetch(response, () => new OpenAICompatibleProvider(config).stream(request, () => undefined)),
    /returned malformed streaming data without usable output/
  );
});

test('does not let a role-only delta mask a malformed SSE completion', async () => {
  const role = JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] });
  const response = chunkedSseResponse(`data: ${role}\n\ndata: {not-json}\n\ndata: [DONE]\n\n`, []);

  await assert.rejects(
    withFetch(response, () => new OpenAICompatibleProvider(config).stream(request, () => undefined)),
    /returned malformed streaming data without usable output/
  );
});

test('keeps usable output when one SSE frame is malformed', async () => {
  const content = JSON.stringify({ choices: [{ delta: { content: 'Survived.' } }] });
  const response = chunkedSseResponse(`data: ${content}\n\ndata: {not-json}\n\ndata: [DONE]\n\n`, []);
  const streamed: string[] = [];

  const result = await withFetch(response, () =>
    new OpenAICompatibleProvider(config).stream(request, ({ content: part }) => streamed.push(part))
  );

  assert.deepEqual(streamed, ['Survived.']);
  assert.equal(result.content, 'Survived.');
});

test('propagates an error envelope delivered by the non-streaming endpoint', async () => {
  const response = Response.json({ error: { message: 'model unavailable', code: 'model_error' } });

  await assert.rejects(
    withFetch(response, () => new OpenAICompatibleProvider(config).chat(request)),
    /Test source request failed: model unavailable \(model_error\)/
  );
});

test('provider error text cannot echo its stored credential into renderer-visible failures', async () => {
  await assert.rejects(
    withFetch(
      Response.json({ error: { message: `credential ${config.apiKey} was rejected` } }),
      () => new OpenAICompatibleProvider(config).chat(request)
    ),
    (error: Error) => {
      assert.match(error.message, /credential \[redacted\] was rejected/);
      assert.doesNotMatch(error.message, new RegExp(config.apiKey));
      return true;
    }
  );
});

test('forwards cancellation to the non-streaming inference request', async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let observedSignal: AbortSignal | null | undefined;
  globalThis.fetch = (async (_input, init) => {
    observedSignal = init?.signal;
    return Response.json({ choices: [{ message: { content: 'Done.' } }] });
  }) as typeof fetch;

  try {
    const result = await new OpenAICompatibleProvider(config).chat(request, controller.signal);
    assert.equal(result, 'Done.');
    assert.equal(observedSignal, controller.signal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('prepares an app-managed source and uses its request-time endpoint and credential', async () => {
  const originalFetch = globalThis.fetch;
  const observed: Array<{ url: string; authorization: string | null }> = [];
  let prepared = 0;
  globalThis.fetch = (async (input, init) => {
    observed.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
    });
    return Response.json({ choices: [{ message: { content: 'Ready.' } }] });
  }) as typeof fetch;

  try {
    const provider = new OpenAICompatibleProvider(
      config,
      undefined,
      async () => {
        prepared += 1;
        return { baseUrl: 'http://127.0.0.1:6769/v1', apiKey: 'per-start-key' };
      }
    );
    assert.equal(await provider.chat(request), 'Ready.');
    assert.equal(prepared, 1);
    assert.deepEqual(observed, [
      {
        url: 'http://127.0.0.1:6769/v1/chat/completions',
        authorization: 'Bearer per-start-key',
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('marks a source busy before managed-service preparation and releases it after failure', async () => {
  const events: string[] = [];
  const provider = new OpenAICompatibleProvider(
    config,
    () => {
      events.push('busy');
      return () => events.push('idle');
    },
    async () => {
      events.push('prepare');
      throw new Error('conflicting source is active');
    }
  );

  await assert.rejects(provider.chat(request), /conflicting source is active/);
  assert.deepEqual(events, ['busy', 'prepare', 'idle']);
});

test('explicit source preparation reserves the destination for the lifecycle transition', async () => {
  const manager = ProviderManager.fromConfigs([config]);
  let observedBusy = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  manager.usePrepareProvider(async (providerId) => {
    observedBusy = manager.busy(providerId);
    await held;
  });

  const preparing = manager.prepare(config.id);
  await Promise.resolve();
  assert.equal(observedBusy, true);
  assert.equal(manager.busy(config.id), true);
  assert.equal(manager.anyBusy(), true);

  release();
  await preparing;
  assert.equal(manager.busy(config.id), false);
  assert.equal(manager.anyBusy(), false);
});

test('provider manager dispatches explicit native protocols and preserves legacy chat sources', () => {
  const manager = ProviderManager.fromConfigs([
    config,
    { ...config, id: 'responses', protocol: 'openai-responses' },
    { ...config, id: 'anthropic', protocol: 'anthropic-messages' },
  ]);

  assert.ok(manager.getProvider(config.id) instanceof OpenAICompatibleProvider);
  assert.ok(manager.getProvider('responses') instanceof OpenAIResponsesProvider);
  assert.ok(manager.getProvider('anthropic') instanceof AnthropicMessagesProvider);
});

test('provider manager rejects an unknown explicit protocol instead of downgrading to chat', () => {
  assert.throws(
    () =>
      ProviderManager.fromConfigs([
        { ...config, protocol: 'future-provider-wire' as ProviderConfig['protocol'] },
      ]),
    /Unsupported inference wire protocol: future-provider-wire/
  );
});

test('accepts a complete JSON message when a server ignores streaming', async () => {
  const response = Response.json({
    choices: [
      {
        message: {
          content: 'Done.',
          tool_calls: [
            {
              id: 'call_write',
              type: 'function',
              function: { name: 'write_file', arguments: { path: '/tmp/result', content: 'ok' } },
            },
            {
              id: 'call_shell',
              type: 'function',
              function: { name: 'run_command', arguments: '{"command":"pwd"}' },
            },
          ],
        },
      },
    ],
  });
  const streamed: string[] = [];

  const result = await withFetch(response, () =>
    new OpenAICompatibleProvider(config).stream(request, ({ content }) => streamed.push(content))
  );

  assert.deepEqual(streamed, ['Done.']);
  assert.equal(result.content, 'Done.');
  assert.deepEqual(result.toolCalls, [
    {
      id: 'call_write',
      type: 'function',
      function: {
        name: 'write_file',
        arguments: '{"path":"/tmp/result","content":"ok"}',
      },
    },
    {
      id: 'call_shell',
      type: 'function',
      function: { name: 'run_command', arguments: '{"command":"pwd"}' },
    },
  ] satisfies ToolCall[]);
});

test('advertises tools without sending tool_choice', async () => {
  const originalFetch = globalThis.fetch;
  let postedBody: Record<string, unknown> | undefined;
  globalThis.fetch = (async (_input, init) => {
    postedBody = JSON.parse(String(init?.body));
    return chunkedSseResponse('data: [DONE]\n\n', []);
  }) as typeof fetch;

  try {
    await new OpenAICompatibleProvider(config).stream(
      {
        ...request,
        tools: [
          {
            type: 'function',
            function: {
              name: 'run_command',
              description: 'Run a shell command.',
              parameters: {
                type: 'object',
                properties: { command: { type: 'string' } },
                required: ['command'],
              },
            },
          },
        ],
      },
      () => undefined
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(postedBody?.tools, [
    {
      type: 'function',
      function: {
        name: 'run_command',
        description: 'Run a shell command.',
        parameters: {
          type: 'object',
          properties: { command: { type: 'string' } },
          required: ['command'],
        },
      },
    },
  ]);
  assert.equal(Object.hasOwn(postedBody ?? {}, 'tool_choice'), false);
  assert.equal(postedBody?.stream, true);
});

test('repairs malformed tool arguments in legacy history before sending them', async () => {
  const originalFetch = globalThis.fetch;
  let postedBody: any;
  const malformed = '{"command":"cat > app.py <<EOF\nclass App';
  globalThis.fetch = (async (_input, init) => {
    postedBody = JSON.parse(String(init?.body));
    return chunkedSseResponse('data: [DONE]\n\n', []);
  }) as typeof fetch;

  try {
    await new OpenAICompatibleProvider(config).stream(
      {
        ...request,
        messages: [
          request.messages[0],
          {
            id: 'assistant-1',
            role: 'assistant',
            content: '',
            toolCalls: [
              {
                id: 'broken',
                type: 'function',
                function: { name: 'run_command', arguments: malformed },
              },
            ],
          },
          {
            id: 'broken',
            role: 'tool',
            toolCallId: 'broken',
            name: 'run_command',
            content: 'The call was cut off and did not run.',
          },
        ],
      },
      () => undefined
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  const args = postedBody.messages[1].tool_calls[0].function.arguments;
  assert.doesNotMatch(args, /class App/);
  assert.deepEqual(JSON.parse(args)._antimatter, {
    invalidToolArguments: true,
    reason: 'invalid_json',
    originalCharacters: malformed.length,
  });
});

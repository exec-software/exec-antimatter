import assert from 'node:assert/strict';
import test from 'node:test';

import { OpenAICompatibleProvider } from '../src/api/providers/openai';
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
    /returned only malformed streaming data/
  );
});

test('propagates an error envelope delivered by the non-streaming endpoint', async () => {
  const response = Response.json({ error: { message: 'model unavailable', code: 'model_error' } });

  await assert.rejects(
    withFetch(response, () => new OpenAICompatibleProvider(config).chat(request)),
    /Test source request failed: model unavailable \(model_error\)/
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

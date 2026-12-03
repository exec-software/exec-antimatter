import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { imageTools } from '../mcp/tools/images';
import { ALL_TOOLS } from '../mcp/tools/index';
import { OpenAICompatibleProvider } from '../src/api/providers/openai';
import type { ToolDefinition } from '../src/api/types';
import { withAsk } from '../src/main/ask/tools';
import { buildToolset } from '../src/main/toolPolicy';

// The schema subset accepted by shipped Beholdd versions. Every tool on the
// wire must pass admission even when the model will never call that tool.
const schemaKeywords = new Set([
  'type', 'description', 'enum', 'properties', 'items', 'additionalProperties',
  'required',
]);

function checkSchema(schema: unknown, path: string): void {
  assert.ok(schema && typeof schema === 'object' && !Array.isArray(schema), path);
  const node = schema as Record<string, unknown>;
  for (const key of Object.keys(node)) {
    assert.ok(schemaKeywords.has(key), `${path}: unsupported Beholdd schema keyword ${key}`);
  }
  for (const [key, child] of Object.entries(node.properties ?? {})) {
    checkSchema(child, `${path}.${key}`);
  }
  if (node.items !== undefined) checkSchema(node.items, `${path}.items`);
  if (typeof node.additionalProperties === 'object') {
    checkSchema(node.additionalProperties, `${path}.additionalProperties`);
  }
}

test('Beholdd receives the bundled catalog and ask tool with supported schemas', async (t) => {
  const runtime = withAsk({
    enabledTools: () => ALL_TOOLS.map(({ name, description, inputSchema }) => ({
      serverId: 'antimatter', serverName: 'Workspace tools',
      tool: { name, description, inputSchema: { ...inputSchema }, enabled: true },
    })),
    callTool: async () => { throw new Error('Unexpected tool call in catalog test'); },
  }, {
    runId: 'fixture',
    canAsk: () => true,
    ask: async () => { throw new Error('Unexpected question in catalog test'); },
  });
  const { definitions } = buildToolset(runtime.enabledTools());
  let posted: ToolDefinition[] | undefined;
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => {
    posted = JSON.parse(String(init?.body)).tools;
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const provider = new OpenAICompatibleProvider({
    id: 'beholdd-fixture', kind: 'beholdd', name: 'Beholdd fixture', baseUrl: 'http://beholdd.invalid/v1',
    apiKey: '', supportsStreaming: true, models: [{ id: 'demiurge', name: 'Demiurge' }],
  });
  await provider.stream({
    providerId: 'beholdd-fixture', model: 'demiurge',
    messages: [{ id: 'request', role: 'user', content: 'Check the project.' }], tools: definitions,
  }, () => {});

  assert.deepEqual(posted?.map((tool) => tool.function.name), definitions.map((tool) => tool.function.name));
  for (const { function: tool } of posted) checkSchema(tool.parameters, tool.name);
  assert.ok(posted.some(({ function: tool }) => tool.name === 'antimatter_ask__ask_user'));
  const image = posted.find(({ function: tool }) => tool.name === 'antimatter__image_from_pixels');
  const properties = image?.function.parameters.properties as
    Record<string, { type?: unknown; items?: unknown }> | undefined;
  assert.deepEqual(properties?.pixels?.type, ['array', 'string']);
  assert.deepEqual(properties?.pixels?.items, { type: 'string' });
});

test('a generic source retries one exact pre-inference schema refusal and remembers the wire format', async (t) => {
  const media: ToolDefinition = {
    type: 'function', function: {
      name: 'media', description: 'Generate an image.',
      parameters: { $schema: 'https://json-schema.org/draft-07/schema#', type: 'object',
        properties: { edits: { type: 'array', minItems: 1, maxItems: 100,
          items: { type: 'object', properties: {
            maximum: { type: 'number', minimum: 1, maximum: 10, default: 5 },
          }, required: ['maximum'], additionalProperties: false },
        } }, required: ['edits'] },
    },
  };
  const compound: ToolDefinition = {
    type: 'function', function: { name: 'compound', description: 'Use a union.',
      parameters: { type: 'object', properties: {
        input: { oneOf: [{ type: 'number' }, { type: 'string' }] },
      } },
    },
  };
  const posted: ToolDefinition[][] = [];
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => {
    posted.push(JSON.parse(String(init?.body)).tools);
    if (posted.length === 1) {
      return Response.json({ error: {
        type: 'invalid_request_error', code: 'invalid_request', param: 'tools',
        message: 'parameters.properties.edits: unsupported JSON Schema keyword "maxItems"',
      } }, { status: 400 });
    }
    return Response.json({ choices: [{ message: { content: 'ok', tool_calls: [{
      id: 'hidden', type: 'function', function: { name: 'compound', arguments: '{}' },
    }] } }] });
  });
  const provider = new OpenAICompatibleProvider({
    id: 'generic-byte-server', kind: 'openai-compatible', name: 'Byte server',
    baseUrl: 'http://byte-server.invalid/v1', apiKey: '', supportsStreaming: true,
    models: [{ id: 'model', name: 'Byte model' }],
  });
  const request = { providerId: 'generic-byte-server', model: 'model',
    messages: [{ id: 'request', role: 'user' as const, content: 'Check the project.' }],
    tools: [media, compound] };
  const reply = await provider.stream(request, () => {});
  assert.equal(reply.content, 'ok');
  assert.deepEqual(reply.toolCalls, []);
  assert.deepEqual(posted[0], request.tools);
  assert.deepEqual(posted[1], [{
    ...media, function: { ...media.function, parameters: { type: 'object',
      properties: { edits: { type: 'array', items: { type: 'object',
        properties: { maximum: { type: 'number' } }, required: ['maximum'], additionalProperties: false,
      } } }, required: ['edits'] } },
  }]);
  assert.equal(await provider.chat(request), 'ok');
  assert.equal(posted.length, 3);
  assert.deepEqual(posted[2], posted[1]);
});

test('pixel rows encoded as an array or newline-delimited text write the same PNG', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'antimatter-pixel-rows-'));
  const previousWorkspace = process.env.ANTIMATTER_WORKSPACE;
  process.env.ANTIMATTER_WORKSPACE = workspace;
  t.after(async () => {
    if (previousWorkspace === undefined) delete process.env.ANTIMATTER_WORKSPACE;
    else process.env.ANTIMATTER_WORKSPACE = previousWorkspace;
    await rm(workspace, { recursive: true, force: true });
  });
  const tool = imageTools.find(({ name }) => name === 'image_from_pixels');
  assert.ok(tool);
  const grid = { width: 2, height: 2, palette: { R: '#f00', B: '#00f' } };
  await tool.run({ ...grid, path: 'array.png', pixels: ['RB', 'BR'] }, { workspace });
  await tool.run({ ...grid, path: 'string.png', pixels: 'RB\nBR' }, { workspace });
  assert.deepEqual(await readFile(join(workspace, 'array.png')), await readFile(join(workspace, 'string.png')));
});

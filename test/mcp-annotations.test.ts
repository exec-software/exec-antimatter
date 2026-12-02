import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ALL_TOOLS } from '../mcp/tools/index';

const hints = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const;

test('the MCP stdio server publishes explicit hints for every registered tool', async (t) => {
  const root = process.cwd();
  const output = await mkdtemp(join(tmpdir(), 'antimatter-mcp-catalog-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const entry = join(output, 'server.cjs');
  const requireFromRoot = createRequire(join(root, 'package.json'));
  const { build } = requireFromRoot('esbuild') as typeof import('esbuild');
  await build({
    entryPoints: [join(root, 'mcp/server.ts')],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
  });

  const client = new Client({ name: 'annotation-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    cwd: output,
    env: { ANTIMATTER_WORKSPACE: output },
    stderr: 'ignore',
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name), ALL_TOOLS.map(({ name }) => name));
    for (const { name, annotations } of tools) {
      for (const hint of hints) {
        assert.equal(typeof annotations?.[hint], 'boolean', `${name} must declare ${hint}`);
      }
      if (annotations?.readOnlyHint) assert.equal(annotations.destructiveHint, false, name);
    }

    const byName = new Map(tools.map(({ name, annotations }) => [name, annotations]));
    assert.deepEqual(byName.get('read_file'),
      { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    assert.deepEqual(byName.get('write_file'),
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    assert.deepEqual(byName.get('http_request'),
      { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
    assert.deepEqual(byName.get('goetic_create_card'),
      { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
  } finally {
    await client.close();
  }
});

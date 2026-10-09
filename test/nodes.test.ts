import assert from 'node:assert/strict';
import test from 'node:test';

import { listNodes } from '../src/main/nodes';
import { assertNodeKey, nodeKey } from '../src/api/nodes';
import type { Recipe } from '../src/main/recipes';

const peer = (name: string, host: string, port: number, start: string | null = null) =>
  ({ name, host, port, start, startTimeoutMs: 1000 });

const recipe = (id: string, name: string, models: string[], peers: ReturnType<typeof peer>[]): Recipe =>
  ({ id, name, models, peers } as Recipe);

test('two recipes naming one box collapse into a single node keeping both reasons', async () => {
  const recipes = [
    recipe('mimo', 'MiMo across both boxes', ['mimo-v26-flash'], [peer('the second box', '192.0.2.220', 50052, 'ssh ...')]),
    recipe('glm', 'GLM striped', ['glm-5.3'], [peer('the second box', '192.0.2.220', 50052), peer('kobold', '192.0.2.221', 50052)]),
  ];
  const nodes = await listNodes({
    recipes: () => recipes,
    probe: async (host) => host === '192.0.2.220',
    now: () => 1234,
  });

  assert.equal(nodes.length, 2, 'the shared peer is one node, not two');
  // Reachable first: a roster reads as "what can I use right now".
  assert.deepEqual(nodes.map((node) => node.key), ['192.0.2.220:50052', '192.0.2.221:50052']);

  const [shared] = nodes;
  assert.deepEqual(shared.recipes, ['MiMo across both boxes', 'GLM striped']);
  assert.deepEqual(shared.models, ['mimo-v26-flash', 'glm-5.3']);
  assert.equal(shared.reachable, true);
  assert.equal(shared.probedAt, 1234);
  // Any recipe that knows how to start it makes the node startable, even though the second
  // recipe declares the same peer without a start command.
  assert.equal(shared.startable, true);

  assert.equal(nodes[1].reachable, false);
  assert.equal(nodes[1].startable, false);
});

test('a probe that throws is a box that is not answering', async () => {
  const nodes = await listNodes({
    recipes: () => [recipe('r', 'R', ['m'], [peer('flaky', 'nowhere.invalid', 50052)])],
    probe: async () => { throw new Error('ENOTFOUND'); },
  });
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].reachable, false);
  assert.ok(nodes[0].probedAt !== null, 'it was probed, and the answer was no');
});

test('no recipes means no boxes rather than an error', async () => {
  assert.deepEqual(await listNodes({ recipes: () => [], probe: async () => true }), []);
});

test('a node key is a host:port and nothing that could become a runtime flag', () => {
  for (const good of ['192.0.2.220:50052', 'mimic:50052', 'exec-kobold.local:8080', '[::1]:50052']) {
    assert.equal(assertNodeKey(good), good);
  }
  for (const bad of [
    '192.0.2.220', ':50052', '192.0.2.220:0', '192.0.2.220:65536', '192.0.2.220:abc',
    'host:50052\nrpc = elsewhere:1', 'http://host:50052', 'user@host:22', '', 42, null,
  ]) {
    assert.throws(() => assertNodeKey(bad), /host:port/, `rejected ${JSON.stringify(bad)}`);
  }
  assert.equal(nodeKey('192.0.2.220', 50052), '192.0.2.220:50052');
});

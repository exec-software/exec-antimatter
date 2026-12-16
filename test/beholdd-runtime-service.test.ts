import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BeholddRuntimeService, RuntimeServiceRouter, isBeholddRuntimeBinding, isRuntimeBinding,
  type BeholddRuntimeBinding,
} from '../src/main/beholddRuntimeService';
import type { LocalRuntimeBinding, LocalRuntimeSettings } from '../src/main/localRuntimeService';

const BINDING: BeholddRuntimeBinding = {
  version: 1, kind: 'beholdd', sourceId: 'beholder', model: 'qwen4-35b-a3b-ud-q4_k_xl',
  endpoint: 'http://127.0.0.1:6767', baseline: { contextTokens: 1_048_576, parallel: 4 },
};

interface Call { url: string; method: string; apiKey?: string; body?: unknown }

function service(reply: (call: Call) => { status: number; body: unknown }, busy: boolean | string = false) {
  const calls: Call[] = [];
  const instance = new BeholddRuntimeService({
    busy: () => busy,
    request: async (input) => { calls.push(input); return reply(input); },
  });
  return { instance, calls };
}

const ok = (context: number, slots: number) => ({ status: 200, body: { ok: true, context, slots, verified: 'llama.cpp /slots' } });

test('a source that is not beholdd is never probed', async () => {
  const { instance, calls } = service(() => ok(1024, 1));
  assert.equal(await instance.discover({ sourceId: 's', baseUrl: 'http://127.0.0.1:8080', model: 'm', kind: 'llama-cpp' }), null);
  assert.deepEqual(calls, [], 'an engine that cannot answer this must not be asked');
});

test('a beholdd too old for the runtime endpoint reports no support rather than appearing to work', async () => {
  // v9 and earlier have no /runtime route at all. Returning null is what makes the card say
  // "not supported"; inventing a binding here would offer a control that fails at apply.
  const { instance } = service(() => ({ status: 404, body: { error: 'not found' } }));
  assert.equal(await instance.discover({ sourceId: 'beholder', baseUrl: 'http://127.0.0.1:6767', model: 'm', kind: 'beholdd' }), null);
});

test('discovery binds the configured baseline, not whatever is loaded now', async () => {
  const { instance, calls } = service(() => ({
    status: 200,
    body: { ok: true, context: 65_536, slots: 1, overridden: true, baseline: { context: 1_048_576, slots: 4 } },
  }));
  const binding = await instance.discover({ sourceId: 'beholder', baseUrl: 'http://127.0.0.1:6767/v1', model: 'qwen4', apiKey: 'k', kind: 'beholdd' });
  assert.ok(binding);
  assert.deepEqual(binding.baseline, { contextTokens: 1_048_576, parallel: 4 },
    'the baseline is what restore returns to, so it must come from config, not from a live override');
  assert.equal(binding.endpoint, 'http://127.0.0.1:6767', 'a /v1 suffix must not become part of the binding');
  assert.equal(calls[0].apiKey, 'k');
  assert.match(calls[0].url, /\/v1\/models\/qwen4\/runtime$/);
});

test('an unreachable engine is not supported, not an error', async () => {
  const instance = new BeholddRuntimeService({ busy: () => false, request: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(await instance.discover({ sourceId: 'b', baseUrl: 'http://127.0.0.1:6767', model: 'm', kind: 'beholdd' }), null);
});

test('applying sends the allocation and returns what the engine confirmed', async () => {
  const { instance, calls } = service(() => ok(1_048_576, 2));
  const settings = await instance.apply(BINDING, { contextTokens: 1_048_576, parallel: 2 });
  assert.deepEqual(settings, { contextTokens: 1_048_576, parallel: 2 });
  assert.equal(calls[0].method, 'PUT');
  assert.deepEqual(calls[0].body, { context: 1_048_576, slots: 2 });
});

test('restore clears the override instead of re-sending the captured numbers', async () => {
  // Sending the baseline's numbers back would pin them: a later edit to beholdd's config.yaml
  // would then be shadowed by a profile that still believes in the old value.
  const { instance, calls } = service(() => ok(1_048_576, 4));
  await instance.restore(BINDING);
  assert.deepEqual(calls[0].body, { restore: true });
});

test('a quantization switch is refused rather than half-applied', async () => {
  const { instance, calls } = service(() => ok(1_048_576, 2));
  await assert.rejects(
    () => instance.apply(BINDING, { contextTokens: 1_048_576, parallel: 2, modelPath: '/models/other.gguf' }),
    /quantization is not available/i);
  assert.deepEqual(calls, [], 'nothing may be applied when part of the profile cannot be');
});

test("the engine's own verification failure is what the user is told", async () => {
  const { instance } = service(() => ({
    status: 500,
    body: { ok: false, error: 'the reloaded engine does not report the requested allocation', observed: null },
  }));
  await assert.rejects(() => instance.apply(BINDING, { contextTokens: 1_048_576, parallel: 4 }), (error: Error) => {
    assert.match(error.message, /does not report the requested allocation/);
    assert.match(error.message, /did not come back up/, 'observed:null means a failed load, which is a different fix');
    return true;
  });
});

test('a success the engine cannot substantiate is not reported as applied', async () => {
  const { instance } = service(() => ({ status: 200, body: { ok: true } }));
  await assert.rejects(() => instance.apply(BINDING, { contextTokens: 1_048_576, parallel: 2 }), /did not report what it applied/);
});

test('a busy engine is not reconfigured underneath its own work', async () => {
  const { instance, calls } = service(() => ok(1_048_576, 2), 'A chat turn is running.');
  await assert.rejects(() => instance.apply(BINDING, { contextTokens: 1_048_576, parallel: 2 }), /A chat turn is running\./);
  assert.deepEqual(calls, []);
});

test('an allocation outside the shared limits reads as unreadable, not as a profile', async () => {
  const { instance } = service(() => ({ status: 200, body: { ok: true, context: 1_048_576, slots: 99 } }));
  await assert.rejects(() => instance.inspect(BINDING), /could not be read/);
});

test('the two binding shapes stay distinguishable', () => {
  const local: LocalRuntimeBinding = {
    version: 1, sourceId: 's', model: 'm', endpoint: 'http://127.0.0.1:8080', unit: 'llama.service',
    baselineArgv: ['/opt/llama-server', '--ctx-size', '4096', '--parallel', '1'],
    executable: { path: '/opt/llama-server', dev: 1, ino: 2, size: 3, mtimeMs: 4 },
    unitFingerprint: 'a'.repeat(64), baseline: { contextTokens: 4096, parallel: 1 }, uid: 1000,
  };
  assert.equal(isBeholddRuntimeBinding(BINDING), true);
  assert.equal(isBeholddRuntimeBinding(local), false, 'a systemd binding must not be driven over HTTP');
  assert.equal(isRuntimeBinding(BINDING), true);
  assert.equal(isRuntimeBinding({ ...BINDING, baseline: { contextTokens: 1_048_576, parallel: 0 } }), false);
  assert.equal(isRuntimeBinding({ ...BINDING, endpoint: 'http://127.0.0.1:6767/v1' }), false,
    'an unnormalised endpoint would never compare equal to its source again');
});

test('each binding reaches the service that understands it', async () => {
  const seen: string[] = [];
  const local = {
    discover: async () => { seen.push('local.discover'); return null; },
    inspect: async () => { seen.push('local.inspect'); return { contextTokens: 4096, parallel: 1 } as LocalRuntimeSettings; },
    apply: async () => { seen.push('local.apply'); return { contextTokens: 4096, parallel: 1 } as LocalRuntimeSettings; },
    restore: async () => { seen.push('local.restore'); return { contextTokens: 4096, parallel: 1 } as LocalRuntimeSettings; },
  };
  const { instance } = service(() => ok(1_048_576, 2));
  const router = new RuntimeServiceRouter(local as never, instance);

  const localBinding = { version: 1, sourceId: 's', model: 'm', endpoint: 'http://127.0.0.1:8080' } as LocalRuntimeBinding;
  await router.apply(BINDING, { contextTokens: 1_048_576, parallel: 2 });
  await router.apply(localBinding, { contextTokens: 4096, parallel: 1 });
  await router.inspect(localBinding);
  assert.deepEqual(seen, ['local.apply', 'local.inspect'], 'the beholdd binding must not touch the systemd path');

  // Discovery falls through, so a plain llama-server behind a non-beholdd source still binds.
  await router.discover({ sourceId: 's', baseUrl: 'http://127.0.0.1:8080', model: 'm', kind: 'llama-cpp' });
  assert.equal(seen.at(-1), 'local.discover');
});

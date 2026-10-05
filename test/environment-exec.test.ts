import assert from 'node:assert/strict';
import test from 'node:test';
import { current, shutdown, start, stop, type RunSpec } from '../src/main/environment/exec';

const spec: RunSpec = { command: 'nyinterpreter', args: ['fresh.nil'], cwd: '/workspace', label: 'Ny' };
type PtyModule = typeof import('node-pty');
function fakeModule() {
  let launches = 0; let kills = 0;
  const child = { pid: 42, onData() {}, onExit() {}, kill() { kills++; } };
  const module = { spawn() { launches++; return child; } } as unknown as PtyModule;
  return { module, get launches() { return launches; }, get kills() { return kills; } };
}

test('Stop and workspace shutdown cancel a pending native-module launch before any process starts', async () => {
  for (const cancel of [stop, shutdown]) {
    const fake = fakeModule(); let loaded!: (module: PtyModule) => void;
    const launched = start(spec, () => new Promise((resolve) => { loaded = resolve; }));
    cancel(); loaded(fake.module);
    await assert.rejects(launched, /cancelled before/);
    assert.equal(fake.launches, 0);
  }
  shutdown();
});

test('a newer run supersedes a pending launch, then normal Stop still kills its process', async () => {
  const fake = fakeModule(); let loaded!: (module: PtyModule) => void;
  try {
    const stale = start(spec, () => new Promise((resolve) => { loaded = resolve; }));
    const fresh = await start({ ...spec, args: ['new.nil'] }, async () => fake.module);
    loaded(fake.module); await assert.rejects(stale, /cancelled before/);
    assert.equal(fake.launches, 1); assert.equal(current()?.id, fresh.id);
    assert.deepEqual(current()?.spec.args, ['new.nil']);
    stop(); assert.equal(fake.kills, 1);
  } finally { shutdown(); }
});

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ModelRuntimeProfileState } from '../src/api/modelRuntimeProfiles';
import { assertWorkloadSettings, type ModelWorkloadsView } from '../src/api/modelWorkloads';
import type { ProviderConfig } from '../src/api/types';
import type { ModelChoice } from '../src/main/modelChoice';
import { createModelProfileActivator, type ModelProfileActivationDependencies } from '../src/main/modelProfileActivation';
import * as modelProfiles from '../src/main/modelProfiles';

const clone = <T>(value: T): T => structuredClone(value);
const defer = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function fixture(runtimeProfileId: string | undefined = 'runtime-wide') {
  const source: ProviderConfig = { id: 'local', name: 'Local', kind: 'llama-cpp', protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:6769/v1', apiKey: '', supportsStreaming: true,
    models: [{ id: 'coder', name: 'Coder', contextWindow: 65536 }] };
  const workloads: ModelWorkloadsView = { providerId: source.id, modelId: 'coder', defaultId: 'wide', workloads: [
    { id: 'wide', name: 'Wide', description: '', settings: { contextTokens: 32768, ...(runtimeProfileId ? { runtimeProfileId } : {}) } },
  ] };
  const state: ModelRuntimeProfileState = { sourceId: 'local', modelId: 'coder', supported: true, captured: true,
    busy: false, applying: false, activeProfileId: 'runtime-base', actual: { contextTokens: 16384, parallel: 1 }, quantizations: [],
    profiles: [
      { id: 'runtime-base', name: 'Straight shot', baseline: true, contextTokens: 16384, parallel: 1, createdAt: 1, updatedAt: 1 },
      { id: 'runtime-wide', name: 'Wide', baseline: false, contextTokens: 32768, parallel: 2, modelPath: '/owned/coder-q8.gguf', createdAt: 1, updatedAt: 1 },
    ] };
  let selected: ModelChoice | null = { providerId: 'other', modelId: 'current' };
  const calls: string[] = [];
  const deps: ModelProfileActivationDependencies = {
    source: (id) => id === source.id ? clone(source) : undefined,
    workloads: () => clone(workloads),
    runtime: {
      state: async () => { calls.push('state'); return clone(state); },
      apply: async (sourceId, modelId, id) => {
        calls.push(`apply:${sourceId}:${modelId}:${id}`);
        const profile = state.profiles.find((entry) => entry.id === id)!;
        state.activeProfileId = id;
        state.actual = { contextTokens: profile.contextTokens, parallel: profile.parallel, ...(profile.modelPath ? { modelPath: profile.modelPath } : {}) };
        return clone(state);
      },
    },
    current: () => clone(selected),
    save: (value) => { calls.push('save'); selected = clone(value); return clone(value); },
    selected: () => { calls.push('selected'); },
  };
  return { source, workloads, state, calls, deps, selected: () => selected,
    choose: (value: ModelChoice | null) => { selected = value; }, activate: createModelProfileActivator(deps) };
}

test('runtime links validate and survive save/read without applying an engine or mutating legacy settings', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'antimatter-profile-links-'));
  const file = join(directory, 'profiles.json');
  modelProfiles.useConfigPath(file);
  t.after(() => { modelProfiles.useConfigPath(join(directory, 'unused')); rmSync(directory, { recursive: true, force: true }); });
  const settings = { instructions: 'Small patches.', contextTokens: 32768, runtimeProfileId: '20cfc3cb-7f2c-4fbd-9aaf-1bcce0e335c2' };
  modelProfiles.createWorkload('local', 'coder', { name: 'Coding', settings });
  const bytes = readFileSync(file, 'utf8');
  modelProfiles.useConfigPath(file);
  assert.deepEqual(modelProfiles.listWorkloads('local', 'coder').workloads[0].settings, settings);
  assert.equal(modelProfiles.resolve({ providerId: 'local', modelId: 'coder' }).instructions, 'Small patches.');
  assert.equal(readFileSync(file, 'utf8'), bytes, 'reading and resolving a linked profile do not write or activate it');
  for (const bad of ['', '../runtime', '/tmp/runtime', 'unit.service; shutdown', 'x\n', 1, null]) {
    assert.throws(() => assertWorkloadSettings({ runtimeProfileId: bad }), /saved engine profile/);
  }
  modelProfiles.updateWorkload('local', 'coder', 'coding', { settings: { instructions: 'Unlinked.' } });
  assert.equal(modelProfiles.listWorkloads('local', 'coder').workloads[0].settings.runtimeProfileId, undefined);
});

test('a linked profile is selected only after its runtime is applied and verified', async () => {
  const f = fixture();
  const result = await f.activate('local', 'coder', 'wide');
  assert.deepEqual(result, { providerId: 'local', modelId: 'coder', workloadId: 'wide' });
  assert.deepEqual(f.calls, ['state', 'apply:local:coder:runtime-wide', 'save', 'selected']);
});

test('unlinked profiles and models with no profiles never inspect or apply an engine', async () => {
  const f = fixture();
  delete f.workloads.workloads[0].settings.runtimeProfileId;
  await f.activate('local', 'coder', 'wide');
  assert.deepEqual(f.calls, ['save', 'selected']);
  f.calls.length = 0; f.workloads.defaultId = ''; f.workloads.workloads = [];
  assert.deepEqual(await f.activate('local', 'coder'), { providerId: 'local', modelId: 'coder' });
  assert.deepEqual(f.calls, ['save', 'selected']);
});

test('omitting a profile id resolves and activates the current named default', async () => {
  const f = fixture();
  assert.equal((await f.activate('local', 'coder')).workloadId, 'wide');
  assert.ok(f.calls.includes('apply:local:coder:runtime-wide'));
});

test('a verified active allocation can select its prompt profile without restarting a busy engine', async () => {
  const f = fixture();
  f.state.activeProfileId = 'runtime-wide'; f.state.busy = true;
  f.state.actual = { contextTokens: 32768, parallel: 2, modelPath: '/owned/coder-q8.gguf' };
  await f.activate('local', 'coder', 'wide');
  assert.deepEqual(f.calls, ['state', 'save', 'selected']);
});

test('an active id without verified allocation is applied before selection', async () => {
  const f = fixture(); f.state.activeProfileId = 'runtime-wide'; f.state.actual = null;
  await f.activate('local', 'coder', 'wide');
  assert.ok(f.calls.includes('apply:local:coder:runtime-wide'));
});

test('an engine switch in flight cannot select the allocation it is leaving', async () => {
  const f = fixture(); f.state.activeProfileId = 'runtime-wide'; f.state.applying = true;
  f.state.actual = { contextTokens: 32768, parallel: 2, modelPath: '/owned/coder-q8.gguf' };
  await assert.rejects(f.activate('local', 'coder', 'wide'), /engine is busy/);
  assert.deepEqual(f.calls, ['state']);
  assert.deepEqual(f.selected(), { providerId: 'other', modelId: 'current' });
});

test('missing model, source, workload, and invalid ids are rejected without fallback or side effects', async () => {
  const f = fixture();
  await assert.rejects(f.activate('missing', 'coder', 'wide'), /still configured/);
  await assert.rejects(f.activate('local', 'missing', 'wide'), /still configured/);
  await assert.rejects(f.activate('local', '', 'wide'), /still configured/);
  await assert.rejects(f.activate('local', 'coder', 'missing'), /no longer exists/);
  await assert.rejects(f.activate('local', 'coder', '../wide'), /workload id/);
  await assert.rejects(f.activate('local', 'coder', null), /workload id/);
  assert.deepEqual(f.calls, []);
});

test('missing links, wrong model replies and unavailable runtime support never switch models', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.state.profiles = []; },
    (f: ReturnType<typeof fixture>) => { f.state.modelId = 'other'; },
    (f: ReturnType<typeof fixture>) => { f.state.supported = false; f.state.reason = 'Unsupported source'; },
  ]) {
    const f = fixture(); mutate(f);
    await assert.rejects(f.activate('local', 'coder', 'wide'));
    assert.deepEqual(f.calls, ['state']);
    assert.deepEqual(f.selected(), { providerId: 'other', modelId: 'current' });
  }
});

test('busy and failed engine application leave the current model choice intact', async () => {
  for (const state of ['busy', 'applying'] as const) {
    const f = fixture(); f.state[state] = true;
    await assert.rejects(f.activate('local', 'coder', 'wide'), /engine is busy/);
    assert.deepEqual(f.calls, ['state']);
  }
  const f = fixture(); f.deps.runtime.apply = async () => { f.calls.push('apply'); throw new Error('Engine verification failed'); };
  await assert.rejects(f.activate('local', 'coder', 'wide'), /verification failed/);
  assert.deepEqual(f.calls, ['state', 'apply']);
  assert.deepEqual(f.selected(), { providerId: 'other', modelId: 'current' });
});

test('an unverified or changed runtime result is not reported as successful activation', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.state.actual = null; },
    (f: ReturnType<typeof fixture>) => { f.state.activeProfileId = 'runtime-base'; },
    (f: ReturnType<typeof fixture>) => { f.state.profiles[1].contextTokens = 4096; f.state.actual = { contextTokens: 4096, parallel: 2 }; },
  ]) {
    const f = fixture();
    f.deps.runtime.apply = async () => { mutate(f); return clone(f.state); };
    await assert.rejects(f.activate('local', 'coder', 'wide'), /did not verify/);
    assert.deepEqual(f.calls, ['state']);
    assert.deepEqual(f.selected(), { providerId: 'other', modelId: 'current' });
  }
});

test('a newer model choice made during inspection is kept and prevents engine application', async () => {
  const f = fixture(); const pending = defer<ModelRuntimeProfileState>();
  f.deps.runtime.state = () => pending.promise;
  const activation = f.activate('local', 'coder', 'wide');
  f.choose({ providerId: 'newer', modelId: 'selection' }); pending.resolve(clone(f.state));
  await assert.rejects(activation, /newer selection has been kept/);
  assert.deepEqual(f.calls, []);
});

test('source or workload changes during inspection prevent engine application', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.source.baseUrl = 'http://127.0.0.1:7777/v1'; },
    (f: ReturnType<typeof fixture>) => { f.source.models = []; },
    (f: ReturnType<typeof fixture>) => { f.workloads.workloads[0].settings.instructions = 'Changed'; },
    (f: ReturnType<typeof fixture>) => { f.workloads.workloads = []; },
  ]) {
    const f = fixture(); const pending = defer<ModelRuntimeProfileState>();
    f.deps.runtime.state = () => pending.promise;
    const activation = f.activate('local', 'coder', 'wide'); mutate(f); pending.resolve(clone(f.state));
    await assert.rejects(activation, /changed during activation/);
    assert.deepEqual(f.calls, []);
  }
});

test('server observations and display labels may refresh without changing the selected identity', async () => {
  const f = fixture(); const pending = defer<ModelRuntimeProfileState>();
  f.deps.runtime.state = () => pending.promise;
  const activation = f.activate('local', 'coder', 'wide');
  f.source.models[0].name = 'Renamed coder';
  f.source.models[0].contextWindow = 32768;
  f.source.models.push({ id: 'another', name: 'Another model' });
  pending.resolve(clone(f.state));
  await activation;
  assert.equal(f.selected()?.workloadId, 'wide');
});

test('a profile or selection changed during runtime apply cannot be overwritten by its late result', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.workloads.workloads[0].settings.runtimeProfileId = 'runtime-base'; },
    (f: ReturnType<typeof fixture>) => { f.choose({ providerId: 'newer', modelId: 'selection' }); },
  ]) {
    const f = fixture(); const started = defer<void>(); const pending = defer<ModelRuntimeProfileState>();
    f.deps.runtime.apply = () => { started.resolve(); return pending.promise; };
    const activation = f.activate('local', 'coder', 'wide'); await started.promise; mutate(f);
    pending.resolve(clone(f.state));
    await assert.rejects(activation, /changed during activation/);
    assert.deepEqual(f.calls, ['state']);
  }
});

test('parallel activation is refused and the guard is released after a failed operation', async () => {
  const f = fixture(); const pending = defer<ModelRuntimeProfileState>();
  f.deps.runtime.state = () => pending.promise;
  const first = f.activate('local', 'coder', 'wide');
  await assert.rejects(f.activate('local', 'coder', 'wide'), /current profile activation/);
  pending.reject(new Error('Probe failed'));
  await assert.rejects(first, /Probe failed/);
  f.deps.runtime.state = async () => clone(f.state);
  await f.activate('local', 'coder', 'wide');
  assert.equal(f.selected()?.workloadId, 'wide');
});

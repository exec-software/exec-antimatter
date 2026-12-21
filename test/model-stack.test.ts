import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  REQUIRED_COMPONENTS, formatBytes, planStack, stackReady,
  type ComponentReport, type StackComponent, type StackReport,
} from '../src/api/modelStack';
import { ModelStackService, type StepExecutor } from '../src/main/modelStack';

/**
 * The stack service, driven with probes and executors that do nothing.
 *
 * `CONTRIBUTING.md` is explicit that a model download must not be part of an ordinary test, and
 * these are why the executors are injected rather than written into the service: the sequencing,
 * the cancellation and the manifest are exactly the parts that go wrong, and they are all here.
 */

/** What a real venv step leaves behind: the interpreter detection looks for. */
function provisionVenv(root: string): void {
  const directory = join(root, 'venv', process.platform === 'win32' ? 'Scripts' : 'bin');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, process.platform === 'win32' ? 'python.exe' : 'python3'), '#!/bin/sh\n');
}

/** What a real weights step leaves behind: tensors, not just a config. */
function provisionWeights(root: string, name: string): void {
  mkdirSync(join(root, 'weights', name), { recursive: true });
  writeFileSync(join(root, 'weights', name, 'model.safetensors'), 'x');
}

/** Filled in per test, so an executor can close over the service it belongs to. */
const executors: Partial<Record<StackComponent, StepExecutor>> = {};

function fixture(t: test.TestContext, options: {
  probe?: (command: string, args: string[]) => string | null;
  executors?: Partial<Record<StackComponent, StepExecutor>>;
  notify?: (progress: unknown) => void;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-stack-'));
  for (const key of Object.keys(executors) as StackComponent[]) delete executors[key];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const service = new ModelStackService({
    root,
    probe: options.probe ?? (() => null),
    executors: options.executors ?? executors,
    notify: options.notify as never,
  });
  return { root, service };
}

const stateOf = (report: StackReport, component: StackComponent): ComponentReport['state'] =>
  report.components.find((entry) => entry.component === component)!.state;

/** A probe that answers like a machine with a usable Python and an NVIDIA card. */
const capable = (command: string): string | null => {
  if (command === 'python3') return 'Python 3.12.4';
  if (command === 'nvidia-smi') return 'NVIDIA GeForce RTX 4090, 24564, 565.57.01';
  return null;
};

// ---------------------------------------------------------------------------- detection

test('a machine with nothing installed reports fresh, and says why the CPU is not a path', (t) => {
  const { service } = fixture(t);
  const report = service.report();
  assert.equal(report.fresh, true);
  assert.equal(report.ready, false);
  assert.equal(report.gpu.accelerator, 'cpu');
  assert.match(report.gpu.warning ?? '', /tens of minutes per mesh/);
  assert.equal(stateOf(report, 'python'), 'absent');
  assert.equal(stateOf(report, 'venv'), 'absent');
});

test('a supported Python and an NVIDIA card are detected and reported with their versions', (t) => {
  const { service } = fixture(t, { probe: capable });
  const report = service.report();
  assert.equal(report.gpu.accelerator, 'cuda');
  assert.equal(report.gpu.name, 'NVIDIA GeForce RTX 4090');
  assert.equal(report.gpu.vramGib, 24);
  assert.equal(report.gpu.warning, null, '24 GiB is above the threshold, so there is nothing to warn about');
  assert.equal(stateOf(report, 'python'), 'ready');
  assert.equal(report.components.find((entry) => entry.component === 'python')!.found, '3.12.4');
});

test('a Python outside the supported range is unusable rather than absent, and says so', (t) => {
  for (const [version, label] of [['Python 3.9.18', 'too old'], ['Python 3.14.0', 'too new']] as const) {
    const { service } = fixture(t, { probe: (command) => (command === 'python3' ? version : null) });
    const report = service.report();
    assert.equal(stateOf(report, 'python'), 'unusable', label);
    assert.match(report.components.find((entry) => entry.component === 'python')!.detail, /will not replace your system Python/);
  }
});

test('a small card is detected but warned about, because the failure mode is an OOM mid-bake', (t) => {
  const { service } = fixture(t, {
    probe: (command) => (command === 'nvidia-smi' ? 'NVIDIA GeForce RTX 3060, 8192, 550.0' : command === 'python3' ? 'Python 3.12.0' : null),
  });
  const report = service.report();
  assert.equal(report.gpu.vramGib, 8);
  assert.match(report.gpu.warning ?? '', /below what TRELLIS\.2 wants/);
});

test('a weights directory with no tensors in it is a cancelled download, not an install', (t) => {
  const { root, service } = fixture(t, { probe: capable });
  mkdirSync(join(root, 'weights', 'trellis2'), { recursive: true });
  writeFileSync(join(root, 'weights', 'trellis2', 'config.json'), '{}');
  assert.equal(stateOf(service.report({ refresh: true }), 'geometry-weights'), 'unusable');
  writeFileSync(join(root, 'weights', 'trellis2', 'model.safetensors'), 'x');
  assert.equal(stateOf(service.report({ refresh: true }), 'geometry-weights'), 'ready');
});

test('the report is cached until something changes it, so opening the panel does not re-probe', (t) => {
  let calls = 0;
  const { service } = fixture(t, { probe: (command) => { calls += 1; return capable(command); } });
  service.report();
  const after = calls;
  service.report();
  assert.equal(calls, after, 'a second read is served from the cache');
  service.report({ refresh: true });
  assert.ok(calls > after, 'an explicit refresh re-probes');
});

// ---------------------------------------------------------------------------- planning

test('the plan skips what is ready and collects the licences it is about to need', () => {
  const report: StackReport = {
    ready: false, fresh: false, platform: 'linux-x64', root: '/tmp/stack',
    gpu: { accelerator: 'cuda', name: 'card', vramGib: 24, driver: null, warning: null },
    components: [
      { component: 'python', state: 'ready', found: '3.12.0', path: 'python3', detail: '' },
      { component: 'venv', state: 'ready', found: null, path: '/tmp/stack/venv', detail: '' },
      { component: 'torch', state: 'absent', found: null, path: null, detail: '' },
      { component: 'sidecar', state: 'absent', found: null, path: null, detail: '' },
      { component: 'geometry-weights', state: 'absent', found: null, path: null, detail: '' },
      { component: 'texture-weights', state: 'absent', found: null, path: null, detail: '' },
    ],
    blocked: null, checkedAt: new Date().toISOString(),
  };
  const full = planStack(report);
  assert.deepEqual(full.steps.map((step) => step.component), ['torch', 'sidecar', 'geometry-weights', 'texture-weights']);
  assert.ok(full.downloadBytes > 10e9);
  // Both restrictive licences are surfaced, deduplicated, before anything is downloaded.
  assert.deepEqual(full.licences.map((licence) => licence.id).sort(), [
    'BSD-3-Clause', 'MIT (with NVIDIA-licensed dependencies)', 'Tencent Hunyuan Community License',
  ]);

  const geometryOnly = planStack(report, { includeTextures: false });
  assert.equal(geometryOnly.steps.some((step) => step.component === 'texture-weights'), false);
  assert.equal(geometryOnly.licences.some((licence) => licence.id.includes('Hunyuan')), false);
});

test('a step whose prerequisite cannot run is dropped rather than planned to fail halfway', () => {
  const report: StackReport = {
    ready: false, fresh: true, platform: 'linux-x64', root: '/tmp/stack',
    gpu: { accelerator: 'cpu', name: null, vramGib: null, driver: null, warning: null },
    components: [
      // No usable interpreter, and Antimatter does not install one.
      { component: 'python', state: 'unsupported', found: null, path: null, detail: '' },
      { component: 'venv', state: 'absent', found: null, path: null, detail: '' },
      { component: 'torch', state: 'absent', found: null, path: null, detail: '' },
      { component: 'sidecar', state: 'absent', found: null, path: null, detail: '' },
      { component: 'geometry-weights', state: 'absent', found: null, path: null, detail: '' },
      { component: 'texture-weights', state: 'absent', found: null, path: null, detail: '' },
    ],
    blocked: null, checkedAt: new Date().toISOString(),
  };
  // `venv` requires `python`, which is neither ready nor plannable, so the whole chain goes.
  assert.deepEqual(planStack(report).steps.map((step) => step.component), []);
});

test('readiness ignores the optional texture weights', () => {
  const ready = (states: Partial<Record<StackComponent, ComponentReport['state']>>): StackReport => ({
    ready: false, fresh: false, platform: 'linux-x64', root: '/tmp/stack',
    gpu: { accelerator: 'cuda', name: null, vramGib: 24, driver: null, warning: null },
    components: (['python', 'venv', 'torch', 'sidecar', 'geometry-weights', 'texture-weights'] as StackComponent[])
      .map((component) => ({ component, state: states[component] ?? 'absent', found: null, path: null, detail: '' })),
    blocked: null, checkedAt: new Date().toISOString(),
  });
  const everything = Object.fromEntries(REQUIRED_COMPONENTS.map((component) => [component, 'ready' as const]));
  assert.equal(stackReady(ready(everything)), true, 'required components alone are enough');
  assert.equal(stackReady(ready({ ...everything, 'geometry-weights': 'absent' })), false);
});

// ---------------------------------------------------------------------------- installation

test('installing runs the plan in order, records each component, and reports progress', async (t) => {
  const ran: StackComponent[] = [];
  const progress: string[] = [];
  const { root, service } = fixture(t, { probe: capable, notify: (next) => progress.push((next as { phase: string }).phase) });
  // Executors that leave behind what a real one would. Detection re-checks the venv on disk
  // rather than trusting the manifest, so a no-op here would — correctly — still report absent.
  const executor: StepExecutor = async (step, report) => {
    ran.push(step.component);
    report(0.5, `half of ${step.component}`);
    if (step.component === 'venv') provisionVenv(root);
    if (step.component === 'geometry-weights') provisionWeights(root, 'trellis2');
    return '1.0.0-test';
  };
  for (const component of ['venv', 'torch', 'sidecar', 'geometry-weights', 'texture-weights'] as StackComponent[]) {
    executors[component] = executor;
  }

  const result = await service.install({ includeTextures: false });
  assert.equal(result.phase, 'done');
  assert.equal(result.error, null);
  assert.deepEqual(ran, ['venv', 'torch', 'sidecar', 'geometry-weights']);
  assert.equal(result.completed, 4);
  assert.ok(progress.includes('running') && progress.includes('done'));

  // The manifest is what a later run reads, so those components are no longer planned.
  const after = service.report({ refresh: true });
  assert.equal(stateOf(after, 'torch'), 'ready');
  assert.equal(stateOf(after, 'sidecar'), 'ready');
  assert.equal(service.plan({ includeTextures: false, refresh: true }).complete, true);
});

test('a failing step stops the run, names the failure, and leaves later steps unrun', async (t) => {
  const ran: StackComponent[] = [];
  const executor: StepExecutor = async (step) => {
    ran.push(step.component);
    if (step.component === 'torch') throw new Error('no wheel for this platform');
    return '1.0.0-test';
  };
  const { service } = fixture(t, {
    probe: capable,
    executors: { venv: executor, torch: executor, sidecar: executor, 'geometry-weights': executor, 'texture-weights': executor },
  });
  const result = await service.install({ includeTextures: false });
  assert.equal(result.phase, 'failed');
  assert.match(result.error ?? '', /no wheel for this platform/);
  assert.deepEqual(ran, ['venv', 'torch'], 'nothing after the failure was attempted');
  assert.equal(stateOf(service.report({ refresh: true }), 'torch'), 'absent');
});

test('cancelling stops between steps and reports that nothing further was downloaded', async (t) => {
  const ran: StackComponent[] = [];
  let service: ModelStackService;
  const executor: StepExecutor = async (step) => {
    ran.push(step.component);
    if (step.component === 'venv') service!.cancel();
    return '1.0.0-test';
  };
  const built = fixture(t, {
    probe: capable,
    executors: { venv: executor, torch: executor, sidecar: executor, 'geometry-weights': executor },
  });
  service = built.service;
  const result = await service.install({ includeTextures: false });
  assert.equal(result.phase, 'cancelled');
  assert.equal(result.error, null);
  assert.match(result.message, /Nothing further was downloaded/);
  assert.deepEqual(ran, ['venv']);
});

test('a build with no executor for a step refuses by name instead of failing on first download', async (t) => {
  const { service } = fixture(t, { probe: capable });
  await assert.rejects(
    () => service.install({ includeTextures: false }),
    /cannot install .*Isolated environment.*provisioning for those steps is not wired up yet/s,
  );
  assert.equal(service.state().phase, 'idle', 'a refused install leaves no half-started progress behind');
});

test('two installs cannot overlap', async (t) => {
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const executor: StepExecutor = async () => { await gate; return '1.0.0-test'; };
  const { service } = fixture(t, {
    probe: capable,
    executors: { venv: executor, torch: executor, sidecar: executor, 'geometry-weights': executor },
  });
  const first = service.install({ includeTextures: false });
  await assert.rejects(() => service.install({ includeTextures: false }), /already being installed/);
  release!();
  await first;
});

test('an unreadable manifest is treated as nothing installed, and the file is left alone', (t) => {
  const { root, service } = fixture(t, { probe: capable });
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'stack.json'), '{ not json');
  const report = service.report({ refresh: true });
  assert.equal(stateOf(report, 'torch'), 'absent');
  assert.ok(existsSync(join(root, 'stack.json')), 'the damaged file is preserved for inspection');
});

test('removing the stack deletes its directory and resets what was recorded', async (t) => {
  const executor: StepExecutor = async () => '1.0.0-test';
  const { root, service } = fixture(t, {
    probe: capable,
    executors: { venv: executor, torch: executor, sidecar: executor, 'geometry-weights': executor },
  });
  await service.install({ includeTextures: false });
  assert.ok(existsSync(join(root, 'stack.json')));
  const after = service.removeAll();
  assert.equal(existsSync(root), false);
  assert.equal(stateOf(after, 'torch'), 'absent');
  assert.equal(service.state().phase, 'idle');
});

test('a recorded component whose environment was deleted goes back to absent', async (t) => {
  const { root, service } = fixture(t, { probe: capable });
  executors.venv = async () => { provisionVenv(root); return '1.0.0-test'; };
  for (const component of ['torch', 'sidecar', 'geometry-weights'] as StackComponent[]) {
    executors[component] = async (step) => {
      if (step.component === 'geometry-weights') provisionWeights(root, 'trellis2');
      return '1.0.0-test';
    };
  }
  await service.install({ includeTextures: false });
  assert.equal(stateOf(service.report({ refresh: true }), 'torch'), 'ready');

  // Someone deletes the environment by hand. The manifest still says torch was installed, and
  // trusting it would mean a studio that reports ready and fails on the first job.
  rmSync(join(root, 'venv'), { recursive: true, force: true });
  const after = service.report({ refresh: true });
  assert.equal(stateOf(after, 'venv'), 'absent');
  assert.equal(stateOf(after, 'torch'), 'absent');
  assert.equal(after.ready, false);
});

test('the blocked reason names the missing components and points at the setup', (t) => {
  const { service } = fixture(t, { probe: capable });
  const reason = service.blockedReason();
  assert.match(reason ?? '', /not ready/);
  assert.match(reason ?? '', /Open 3D Studio and run its setup/);
});

test('byte sizes read as sizes rather than as digits', () => {
  assert.equal(formatBytes(0), '—');
  assert.equal(formatBytes(900), '900 B');
  assert.equal(formatBytes(2_600_000_000), '2.4 GiB');
});

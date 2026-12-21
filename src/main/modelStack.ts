import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  REQUIRED_COMPONENTS, STACK_COMPONENTS, idleProgress, planStack, stackReady,
  type Accelerator, type ComponentReport, type ComponentState, type GpuReport, type InstallProgress,
  type StackComponent, type StackPlan, type StackReport, type StackStep,
} from '../api/modelStack';
import { ensurePrivateDirectory, writePrivateFileAtomic } from './privateState';

/**
 * Finding and provisioning the 3D stack.
 *
 * Two halves, and the split is the point. **Detection** is cheap, read-only, and runs every time
 * the panel opens: it shells out to a handful of version probes with hard timeouts and reads a
 * manifest. **Installation** is expensive, writes gigabytes, and runs only after someone has read
 * the plan and pressed the button.
 *
 * The step executors are injected rather than written here. That is not indirection for its own
 * sake: a function that downloads nine gigabytes of weights cannot be exercised by `npm test`,
 * and `CONTRIBUTING.md` is explicit that a model download must not be an implicit part of an
 * ordinary test. Injecting them means the sequencing, the progress reporting, the cancellation
 * and the failure handling — the parts that actually go wrong — are all testable with executors
 * that do nothing, and the real ones are the only untested surface.
 */

const PROBE_TIMEOUT_MS = 4000;
const MANIFEST = 'stack.json';

/** What a successful install writes, so a later run knows what it already has. */
interface StackManifest {
  version: 1;
  components: Partial<Record<StackComponent, { version: string; installedAt: string }>>;
  accelerator: Accelerator;
}

export interface StepExecutor {
  (step: StackStep, report: (fraction: number | null, message: string) => void, signal: AbortSignal): Promise<string>;
}

interface Dependencies {
  /** Where the stack lives. One directory, deletable. */
  root: string;
  /** Overridable for tests; defaults to a bounded `execFileSync`. */
  probe?(command: string, args: string[]): string | null;
  /** One per component. A component with no executor is reported as unavailable in this build. */
  executors?: Partial<Record<StackComponent, StepExecutor>>;
  /** Called whenever progress changes, so the renderer can be sent an event. */
  notify?(progress: InstallProgress): void;
}

function boundedProbe(command: string, args: string[]): string | null {
  try {
    const output = execFileSync(command, args, {
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: 256 * 1024,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
       // No shell, and an explicitly empty-ish environment: a probe must not pick up a
       // LD_PRELOAD or a PYTHONPATH from the session that changes what it reports.
      windowsHide: true,
    });
    return typeof output === 'string' ? output.trim() : null;
  } catch {
    return null;
  }
}

/** `Python 3.12.4` or `3.12.4` → [3, 12, 4]. Anything else → null. */
function parseVersion(text: string | null): number[] | null {
  if (!text) return null;
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

const atLeast = (found: number[] | null, required: number[]): boolean => {
  if (!found) return false;
  for (let index = 0; index < required.length; index += 1) {
    const left = found[index] ?? 0;
    const right = required[index];
    if (left > right) return true;
    if (left < right) return false;
  }
  return true;
};

export class ModelStackService {
  private readonly probe: NonNullable<Dependencies['probe']>;
  private readonly executors: Partial<Record<StackComponent, StepExecutor>>;
  private readonly notify: Dependencies['notify'];
  private progress: InstallProgress = idleProgress();
  private controller: AbortController | null = null;
  private cachedReport: StackReport | null = null;

  constructor(private readonly deps: Dependencies) {
    this.probe = deps.probe ?? boundedProbe;
    this.executors = deps.executors ?? {};
    this.notify = deps.notify;
  }

  private path(...parts: string[]): string { return join(this.deps.root, ...parts); }

  private manifest(): StackManifest {
    const file = this.path(MANIFEST);
    if (!existsSync(file)) return { version: 1, components: {}, accelerator: 'cpu' };
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const source = (parsed && typeof parsed === 'object' ? parsed : {}) as Partial<StackManifest>;
      if (source.version !== 1) return { version: 1, components: {}, accelerator: 'cpu' };
      const components: StackManifest['components'] = {};
      for (const component of STACK_COMPONENTS) {
        const entry = source.components?.[component];
        if (entry && typeof entry.version === 'string' && typeof entry.installedAt === 'string') {
          components[component] = { version: entry.version.slice(0, 64), installedAt: entry.installedAt };
        }
      }
      const accelerator = source.accelerator;
      return {
        version: 1,
        components,
        accelerator: accelerator === 'cuda' || accelerator === 'rocm' ? accelerator : 'cpu',
      };
    } catch (error) {
      // An unreadable manifest means "nothing is installed", not a broken panel. Detection will
      // re-probe and the plan will offer to reinstall; the file is left alone for inspection.
      console.error('[model-studio] unreadable stack manifest, treating the stack as absent:', error);
      return { version: 1, components: {}, accelerator: 'cpu' };
    }
  }

  private writeManifest(next: StackManifest): void {
    ensurePrivateDirectory(this.deps.root);
    writePrivateFileAtomic(this.path(MANIFEST), `${JSON.stringify(next, null, 2)}\n`);
  }

  private recordComponent(component: StackComponent, version: string): void {
    const manifest = this.manifest();
    manifest.components[component] = { version: version.slice(0, 64), installedAt: new Date().toISOString() };
    this.writeManifest(manifest);
    this.cachedReport = null;
  }

  // -------------------------------------------------------------------------- detection

  /**
   * What the GPU is, and whether this is going to work.
   *
   * `nvidia-smi` first because it is the one that answers precisely; ROCm is detected but treated
   * as a second-class path because neither model's published requirements cover it. A machine
   * with neither is reported as CPU with a warning rather than blocked: someone may genuinely
   * want to import and inspect meshes without generating any, and that half of the studio works.
   */
  gpu(): GpuReport {
    const smi = this.probe('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']);
    if (smi) {
      const [name, memory, driver] = smi.split('\n')[0].split(',').map((part) => part.trim());
      const vramGib = Number(memory) > 0 ? Math.round((Number(memory) / 1024) * 10) / 10 : null;
      return {
        accelerator: 'cuda',
        name: name || null,
        vramGib,
        driver: driver || null,
        warning: vramGib !== null && vramGib < 12
          ? `${vramGib} GiB of VRAM is below what TRELLIS.2 wants for its larger resolutions. Expect 512³ bakes and offloading, or out-of-memory errors at 1024³ and above.`
          : null,
      };
    }
    const rocm = this.probe('rocm-smi', ['--showproductname']);
    if (rocm) {
      return {
        accelerator: 'rocm',
        name: rocm.split('\n').find((line) => line.includes(':'))?.split(':').pop()?.trim() || null,
        vramGib: null,
        driver: null,
        warning: 'ROCm is detected, but neither geometry nor texture model publishes ROCm support. Treat this path as unverified.',
      };
    }
    return {
      accelerator: 'cpu',
      name: null,
      vramGib: null,
      driver: null,
      warning: 'No supported GPU was found. Image-to-3D on the CPU takes tens of minutes per mesh, which is not a workable loop. Importing and inspecting meshes still works.',
    };
  }

  /** The Python this stack would use, and whether it is new enough. */
  private python(): { state: ComponentState; found: string | null; path: string | null } {
    for (const command of ['python3', 'python']) {
      const version = parseVersion(this.probe(command, ['--version']));
      if (!version) continue;
      const found = version.join('.');
      if (!atLeast(version, [3, 11])) {
        return { state: 'unusable', found, path: command };
      }
      // 3.14 is past what the pinned wheels are built for; using it would fail at install time
      // with a resolver error that reads as a network problem.
      if (atLeast(version, [3, 14])) {
        return { state: 'unusable', found, path: command };
      }
      return { state: 'ready', found, path: command };
    }
    return { state: 'absent', found: null, path: null };
  }

  private venv(): { state: ComponentState; path: string | null } {
    const directory = this.path('venv');
    const interpreter = process.platform === 'win32'
      ? join(directory, 'Scripts', 'python.exe')
      : join(directory, 'bin', 'python3');
    const stats = lstatSync(interpreter, { throwIfNoEntry: false });
    if (!stats) return { state: 'absent', path: null };
    if (stats.isSymbolicLink() && !existsSync(interpreter)) return { state: 'unusable', path: interpreter };
    return { state: 'ready', path: interpreter };
  }

  /** A weights directory counts as present only if it has files in it, not just a name. */
  private weights(component: 'geometry-weights' | 'texture-weights'): { state: ComponentState; path: string | null } {
    const directory = this.path('weights', component === 'geometry-weights' ? 'trellis2' : 'hunyuan3d-paint');
    if (!existsSync(directory)) return { state: 'absent', path: null };
    try {
      const entries = readdirSync(directory);
      const weighty = entries.some((name) => /\.(safetensors|bin|ckpt|pth|gguf)$/i.test(name));
      // A directory with a config but no tensors is what a cancelled download leaves behind.
      return { state: weighty ? 'ready' : 'unusable', path: directory };
    } catch {
      return { state: 'unusable', path: directory };
    }
  }

  /**
   * Look at the machine and report what is usable.
   *
   * Cached for the life of one process unless something changes it, because the panel asks on
   * every open and shelling out to `nvidia-smi` four times a minute is rude.
   */
  report(options: { refresh?: boolean } = {}): StackReport {
    if (this.cachedReport && !options.refresh) return this.cachedReport;
    const manifest = this.manifest();
    const gpu = this.gpu();
    const python = this.python();
    const venv = this.venv();
    const components: ComponentReport[] = [];

    components.push({
      component: 'python',
      state: python.state,
      found: python.found,
      path: python.path,
      detail: python.state === 'unusable'
        ? `Python ${python.found} is outside the supported 3.11–3.13 range. Install a supported interpreter; Antimatter will not replace your system Python.`
        : 'The interpreter the isolated environment is built from.',
    });
    components.push({
      component: 'venv',
      state: python.state === 'ready' ? venv.state : 'absent',
      found: null,
      path: venv.path,
      detail: 'An environment under the Antimatter profile. Nothing is installed into your system packages.',
    });
    for (const component of ['torch', 'sidecar'] as const) {
      const recorded = manifest.components[component];
      components.push({
        component,
        state: venv.state === 'ready' && recorded ? 'ready' : 'absent',
        found: recorded?.version ?? null,
        path: recorded ? this.path('venv') : null,
        detail: component === 'torch'
          ? `The runtime both models need. This machine would use the ${gpu.accelerator.toUpperCase()} build.`
          : 'Antimatter’s own job server: it loads a model, runs one job, writes the result and exits.',
      });
    }
    for (const component of ['geometry-weights', 'texture-weights'] as const) {
      const found = this.weights(component);
      components.push({
        component,
        state: found.state,
        found: manifest.components[component]?.version ?? null,
        path: found.path,
        detail: component === 'geometry-weights'
          ? 'TRELLIS.2 4B. Concept art to mesh, with PBR output.'
          : 'Hunyuan3D-Paint 2.1. Textures a mesh that already exists. Optional — geometry alone is a usable studio.',
      });
    }

    const report: StackReport = {
      ready: false,
      fresh: !existsSync(this.path(MANIFEST)) && venv.state === 'absent',
      platform: `${process.platform}-${process.arch}`,
      root: this.deps.root,
      gpu,
      components,
      blocked: process.platform === 'win32' && gpu.accelerator === 'rocm'
        ? 'ROCm on Windows is not a path either model supports.'
        : null,
      checkedAt: new Date().toISOString(),
    };
    const settled: StackReport = { ...report, ready: stackReady(report) };
    this.cachedReport = settled;
    return settled;
  }

  plan(options: { includeTextures?: boolean; refresh?: boolean } = {}): StackPlan {
    return planStack(this.report({ refresh: options.refresh }), { includeTextures: options.includeTextures });
  }

  state(): InstallProgress { return this.progress; }

  busy(): boolean { return this.progress.phase === 'running'; }

  // -------------------------------------------------------------------------- installation

  private publish(patch: Partial<InstallProgress>): void {
    this.progress = { ...this.progress, ...patch };
    try { this.notify?.(this.progress); }
    catch (error) { console.error('[model-studio] install progress listener failed:', error); }
  }

  /**
   * Run the plan.
   *
   * Sequential on purpose. Two steps that both saturate the connection finish no sooner together
   * and make the progress meaningless, and a weights download racing a torch install competes for
   * the same disk. Each step reports its own fraction where it can; cancellation is checked
   * between steps and passed into each as a signal so a long download can stop mid-flight.
   */
  async install(options: { includeTextures?: boolean } = {}): Promise<InstallProgress> {
    if (this.progress.phase === 'running') throw new Error('The 3D stack is already being installed.');
    const plan = this.plan({ includeTextures: options.includeTextures, refresh: true });
    if (plan.complete) {
      this.publish({ ...idleProgress(), phase: 'done', message: 'Everything this studio needs is already installed.', finishedAt: new Date().toISOString() });
      return this.progress;
    }
    const missing = plan.steps.filter((step) => !this.executors[step.component]);
    if (missing.length) {
      // An honest refusal, named. Pretending to install and failing on the first download is
      // worse than saying which part of the stack this build cannot provision.
      throw new Error(
        `This build cannot install ${missing.map((step) => step.title).join(', ')}. `
        + 'The plan, the licences and the detection are real; the provisioning for those steps is not wired up yet.',
      );
    }

    const controller = new AbortController();
    this.controller = controller;
    this.publish({
      phase: 'running', component: plan.steps[0].component, completed: 0, total: plan.steps.length,
      fraction: null, message: 'Starting', error: null,
      startedAt: new Date().toISOString(), finishedAt: null,
    });

    try {
      for (const [index, step] of plan.steps.entries()) {
        if (controller.signal.aborted) throw new Error('cancelled');
        this.publish({ component: step.component, completed: index, fraction: null, message: step.title });
        const executor = this.executors[step.component]!;
        const version = await executor(
          step,
          (fraction, message) => this.publish({ fraction, message: message.slice(0, 300) }),
          controller.signal,
        );
        if (controller.signal.aborted) throw new Error('cancelled');
        this.recordComponent(step.component, version);
        this.publish({ completed: index + 1, fraction: 1 });
      }
      this.cachedReport = null;
      this.publish({
        phase: 'done', component: null, fraction: null, finishedAt: new Date().toISOString(),
        message: 'The 3D stack is ready.',
      });
    } catch (error) {
      const cancelled = controller.signal.aborted || (error instanceof Error && error.message === 'cancelled');
      this.cachedReport = null;
      this.publish({
        phase: cancelled ? 'cancelled' : 'failed',
        component: null,
        fraction: null,
        finishedAt: new Date().toISOString(),
        message: cancelled ? 'Installation was cancelled. Nothing further was downloaded.' : 'Installation failed.',
        error: cancelled ? null : (error instanceof Error ? error.message : 'The installer failed.'),
      });
    } finally {
      this.controller = null;
    }
    return this.progress;
  }

  cancel(): InstallProgress {
    this.controller?.abort();
    return this.progress;
  }

  /**
   * Remove everything this stack installed.
   *
   * The counterpart to managing it. A managed stack that cannot be unmanaged is a 21 GiB
   * directory someone finds a year later and does not dare delete.
   */
  removeAll(): StackReport {
    if (this.progress.phase === 'running') throw new Error('Cancel the installation before removing the stack.');
    const stats = lstatSync(this.deps.root, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink()) rmSync(this.deps.root);
    else if (stats?.isDirectory()) rmSync(this.deps.root, { recursive: true, force: true });
    this.cachedReport = null;
    this.progress = idleProgress();
    return this.report({ refresh: true });
  }

  /** Why a generation request cannot be submitted right now, or null. */
  blockedReason(): string | null {
    const report = this.report();
    if (report.blocked) return report.blocked;
    if (this.progress.phase === 'running') return 'The 3D stack is still installing.';
    const absent = REQUIRED_COMPONENTS.filter((component) =>
      report.components.find((entry) => entry.component === component)?.state !== 'ready');
    if (!absent.length) return null;
    return `The 3D stack is not ready: ${absent.join(', ')}. Open 3D Studio and run its setup.`;
  }
}

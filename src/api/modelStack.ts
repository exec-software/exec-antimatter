/**
 * The 3D stack: what has to exist on this machine before the studio can generate anything.
 *
 * Antimatter's generators deliberately do not install their runtimes — `generators.ts` says so,
 * and the reasoning there is sound for a ComfyUI someone already runs. The 3D studio is the case
 * that reasoning does not cover: there is no ComfyUI people already have for this, the two models
 * that matter need specific revisions and specific custom code, and a workbench whose first
 * screen is "install Python, then clone these three repositories" is a workbench nobody opens
 * twice.
 *
 * So this one is managed, and the price of managing it is paid here rather than hidden:
 *
 * - Every component is **declared**, with its size, its licence and what it is for. Nothing is
 *   fetched that is not on this list.
 * - Detection runs before any of it, and reports what is already usable. A machine that has a
 *   working CUDA torch does not get a second one.
 * - The plan is **shown and accepted** before a byte moves, licences included. TRELLIS.2 is MIT
 *   but drags in NVIDIA source-licensed rasterisers, and Hunyuan3D is a community licence with
 *   territorial limits — both are things a person building a game to sell has to see first.
 * - It all lands under one directory that can be deleted.
 *
 * This module is pure declaration and pure reporting. `main/modelStack.ts` does the work.
 */

/** Everything the stack installs lives under this, relative to the Antimatter profile. */
export const STACK_DIRECTORY = 'model-studio';

export const STACK_COMPONENTS = [
  'python', 'venv', 'torch', 'sidecar', 'geometry-weights', 'texture-weights',
] as const;
export type StackComponent = (typeof STACK_COMPONENTS)[number];

export type ComponentState =
  /** Present, the right version, and usable as it stands. */
  | 'ready'
  /** Not on this machine. */
  | 'absent'
  /** There, but the wrong version or otherwise unusable; the plan replaces it. */
  | 'unusable'
  /** Cannot be installed here at all — no supported GPU, unsupported platform. */
  | 'unsupported';

export type Accelerator = 'cuda' | 'rocm' | 'cpu';

export interface GpuReport {
  /** What the machine will actually run on, after detection. */
  accelerator: Accelerator;
  name: string | null;
  vramGib: number | null;
  driver: string | null;
  /**
   * Why this is a bad idea, when it is. CPU inference for image-to-3D is not slow, it is
   * unusable — tens of minutes a mesh — and someone should be told that before a 12 GiB
   * download, not after.
   */
  warning: string | null;
}

export interface ComponentReport {
  component: StackComponent;
  state: ComponentState;
  /** The version found, when something was found. */
  found: string | null;
  /** Where it is, for a component that resolves to a path. */
  path: string | null;
  /** One line: what this is and why it is needed. */
  detail: string;
}

export interface StackReport {
  /** True when every required component is ready and the studio can submit a job. */
  ready: boolean;
  /** True when nothing has been installed yet — the state the first-run prompt is for. */
  fresh: boolean;
  platform: string;
  root: string;
  gpu: GpuReport;
  components: ComponentReport[];
  /** Why the stack cannot be installed on this machine, when it cannot. */
  blocked: string | null;
  checkedAt: string;
}

export interface StackLicence {
  /** SPDX id where there is one, otherwise the licence's own name. */
  id: string;
  /** Plain words: what it actually permits, and what it does not. */
  note: string;
  url: string;
}

export interface StackStep {
  component: StackComponent;
  title: string;
  /** What this step does, in one line, shown in the plan. */
  detail: string;
  /** Rough download size. 0 for a step that only runs local commands. */
  downloadBytes: number;
  /** Rough installed size on disk. */
  diskBytes: number;
  licence: StackLicence | null;
  /** Steps that must succeed first. */
  requires: StackComponent[];
}

export interface StackPlan {
  steps: StackStep[];
  downloadBytes: number;
  diskBytes: number;
  licences: StackLicence[];
  /** Nothing to do: every component is already ready. */
  complete: boolean;
}

export type InstallPhase = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface InstallProgress {
  phase: InstallPhase;
  /** The step being worked on, or null when idle or finished. */
  component: StackComponent | null;
  /** Steps finished, out of the plan's total. */
  completed: number;
  total: number;
  /** 0..1 within the current step, where the step can report it. */
  fraction: number | null;
  /** The most recent line of output, trimmed. Never credentials, never full paths of the home. */
  message: string;
  /** Set when the phase is `failed`. */
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export const idleProgress = (): InstallProgress => ({
  phase: 'idle', component: null, completed: 0, total: 0, fraction: null,
  message: '', error: null, startedAt: null, finishedAt: null,
});

// ---------------------------------------------------------------------------- the declaration

const MIT_TRELLIS: StackLicence = {
  id: 'MIT (with NVIDIA-licensed dependencies)',
  note:
    'TRELLIS.2 itself is MIT. Its rasterisers — nvdiffrast and nvdiffrec — are under the NVIDIA ' +
    'Source Code License, which permits research and evaluation only. Shipping assets made with ' +
    'this path in a commercial game needs those dependencies replaced or separately licensed. ' +
    'Read it before you rely on it.',
  url: 'https://huggingface.co/microsoft/TRELLIS.2-4B',
};

const HUNYUAN_COMMUNITY: StackLicence = {
  id: 'Tencent Hunyuan Community License',
  note:
    'Free for most use, including commercial, below a monthly-active-user threshold, but not in ' +
    'the EU, UK or South Korea, and it carries attribution and acceptable-use terms. It is not ' +
    'an OSI-approved licence and the weights are not covered by Antimatter’s own MIT licence.',
  url: 'https://huggingface.co/tencent/Hunyuan3D-2.1',
};

const BSD_TORCH: StackLicence = {
  id: 'BSD-3-Clause',
  note: 'PyTorch and its CUDA wheels. Permissive; the bundled NVIDIA runtime libraries carry their own redistribution terms.',
  url: 'https://github.com/pytorch/pytorch/blob/main/LICENSE',
};

/**
 * The plan, as a template.
 *
 * Sizes are deliberately the honest ones. A CUDA torch wheel is not "a few hundred megabytes",
 * it is two and a half gigabytes before weights, and someone on a metered connection deserves to
 * see that in the dialog rather than discover it from their bill.
 */
const STEP_TEMPLATES: Readonly<Record<StackComponent, Omit<StackStep, 'component'>>> = Object.freeze({
  python: {
    title: 'Python 3.11+',
    detail: 'Uses the interpreter already on this machine. Antimatter does not install a system Python.',
    downloadBytes: 0,
    diskBytes: 0,
    licence: null,
    requires: [],
  },
  venv: {
    title: 'Isolated environment',
    detail: 'A virtual environment under the Antimatter profile, so nothing reaches your system packages.',
    downloadBytes: 0,
    diskBytes: 24 * 1024 * 1024,
    licence: null,
    requires: ['python'],
  },
  torch: {
    title: 'PyTorch',
    detail: 'The runtime both models need, with the accelerator build that matches this machine.',
    downloadBytes: 2_600_000_000,
    diskBytes: 6_400_000_000,
    licence: BSD_TORCH,
    requires: ['venv'],
  },
  sidecar: {
    title: 'Studio sidecar',
    detail: 'Antimatter’s own job server: it loads the models, runs a job, writes a GLB and exits. Pinned, and small.',
    downloadBytes: 180_000_000,
    diskBytes: 420_000_000,
    licence: null,
    requires: ['torch'],
  },
  'geometry-weights': {
    title: 'TRELLIS.2 4B — geometry',
    detail: 'Concept art to mesh, with PBR output up to 1536³. The quality leader among open image-to-3D models.',
    downloadBytes: 9_200_000_000,
    diskBytes: 9_200_000_000,
    licence: MIT_TRELLIS,
    requires: ['sidecar'],
  },
  'texture-weights': {
    title: 'Hunyuan3D-Paint 2.1 — texturing',
    detail: 'Textures an existing mesh with real PBR channels. Used for retexture passes and for meshes you modelled yourself.',
    downloadBytes: 5_600_000_000,
    diskBytes: 5_600_000_000,
    licence: HUNYUAN_COMMUNITY,
    requires: ['sidecar'],
  },
});

export const stackStep = (component: StackComponent): StackStep =>
  ({ component, ...STEP_TEMPLATES[component] });

/** Every component, in install order. */
export const stackSteps = (): StackStep[] => STACK_COMPONENTS.map(stackStep);

/**
 * What the studio needs before it will submit a generation job.
 *
 * Texture weights are not on this list on purpose. Geometry alone is a usable studio — import a
 * mesh, generate a mesh, look at it, note it, shade it — and making a 5.6 GiB optional download
 * a precondition for opening the panel would be the "brochure for a GPU you may not have" that
 * the generator design exists to avoid.
 */
export const REQUIRED_COMPONENTS: readonly StackComponent[] = Object.freeze([
  'python', 'venv', 'torch', 'sidecar', 'geometry-weights',
]);

export const isRequired = (component: StackComponent): boolean => REQUIRED_COMPONENTS.includes(component);

// ---------------------------------------------------------------------------- planning

function componentState(report: StackReport, component: StackComponent): ComponentState {
  return report.components.find((entry) => entry.component === component)?.state ?? 'absent';
}

/**
 * Turn a detection report into the work to be done.
 *
 * Anything already `ready` is skipped, and anything `unsupported` is dropped rather than planned:
 * a plan containing a step that cannot succeed is a plan that fails halfway through, after the
 * person accepted it.
 */
export function planStack(report: StackReport, options: { includeTextures?: boolean } = {}): StackPlan {
  const wanted = STACK_COMPONENTS.filter((component) =>
    isRequired(component) || (options.includeTextures !== false && component === 'texture-weights'));
  const steps: StackStep[] = [];
  for (const component of wanted) {
    const state = componentState(report, component);
    if (state === 'ready' || state === 'unsupported') continue;
    steps.push(stackStep(component));
  }
  /*
   * Drop anything whose prerequisites cannot be satisfied — transitively.
   *
   * One pass is not enough, and the case that proves it is a machine with no supported Python:
   * `venv` is dropped because `python` cannot be installed, but `torch` requires `venv`, which was
   * still in the candidate set when its own prerequisites were checked. The plan then contained a
   * step that could not possibly run, which someone would discover after accepting it. So this
   * iterates to a fixpoint instead: a step survives only when every prerequisite is already ready
   * or is itself still surviving.
   */
  let runnable = steps;
  for (;;) {
    const planned = new Set(runnable.map((step) => step.component));
    const next = runnable.filter((step) =>
      step.requires.every((need) => planned.has(need) || componentState(report, need) === 'ready'));
    if (next.length === runnable.length) break;
    runnable = next;
  }
  const licences: StackLicence[] = [];
  for (const step of runnable) {
    if (step.licence && !licences.some((entry) => entry.id === step.licence!.id)) licences.push(step.licence);
  }
  return {
    steps: runnable,
    downloadBytes: runnable.reduce((total, step) => total + step.downloadBytes, 0),
    diskBytes: runnable.reduce((total, step) => total + step.diskBytes, 0),
    licences,
    complete: runnable.length === 0,
  };
}

/** Whether a report means the studio can submit a job. */
export const stackReady = (report: StackReport): boolean =>
  !report.blocked && REQUIRED_COMPONENTS.every((component) => componentState(report, component) === 'ready');

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

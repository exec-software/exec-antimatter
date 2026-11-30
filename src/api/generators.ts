/**
 * Generators: the things a universe can ask for media from.
 *
 * Media jobs need submission, progress, cancellation and a file result. They use a separate
 * contract from streaming chat, regardless of the model architecture behind an endpoint.
 *
 * Adapters, not one protocol. There is no standard for this and pretending otherwise would mean
 * a compatibility layer that is wrong for every backend. The set is closed and each entry is
 * implemented in main:
 *
 * - `comfy` — a ComfyUI instance on this machine or the LAN. The one most people already have,
 *   and the one that runs Wan, LTX and Hunyuan today without Antimatter shipping a runtime.
 * - `openai-video` — an OpenAI-shaped video endpoint, which is what most hosted services and
 *   several self-hosted servers now expose.
 * - `unit` — an existing user systemd service started on demand, then accessed through its
 *   OpenAI-shaped video endpoint. Antimatter does not install its runtime, weights or unit.
 * - `beholdd-video` — Beholdd’s video job API, using a saved inference connection.
 *
 * A generator is never required. Every universe must be useful with none configured — you can
 * cut, arrange and annotate footage you shot yourself — because the alternative is an expansion
 * that is a brochure for a GPU you may not have.
 */

export type GeneratorKind = 'video' | 'image' | 'audio' | 'speech';

export const GENERATOR_KINDS: readonly GeneratorKind[] = Object.freeze(['video', 'image', 'audio', 'speech']);

export type GeneratorAdapter = 'comfy' | 'openai-video' | 'unit' | 'beholdd-video';

export const GENERATOR_ADAPTERS: readonly GeneratorAdapter[] = Object.freeze(['comfy', 'openai-video', 'unit', 'beholdd-video']);

/**
 * What a generator can actually do.
 *
 * Carried so the workbench offers what the backend can deliver rather than what the marketing
 * said. Asking a 768p checkpoint for 2K does not fail fast — it either upscales silently or
 * runs for twenty minutes and returns mush, and both are worse than a disabled control.
 */
export interface GeneratorResolution {
  width: number;
  height: number;
}

export interface GeneratorCapabilities {
  maxWidth: number;
  maxHeight: number;
  /** Exact supported sizes, when arbitrary dimensions do not produce usable output. */
  resolutions?: readonly GeneratorResolution[];
  /** Longest single clip. Most open video models are a handful of seconds. */
  maxSeconds: number;
  fps: number;
  /** Whether the model emits its own audio, or the cut needs a separate pass. */
  audio: boolean;
  /** Whether a still can be handed in as the first frame. */
  imageToVideo: boolean;
  /** Rough, for the planner and for telling someone why their card cannot run it. */
  vramGibEstimate: number;
}

/**
 * Weights an expansion can offer to fetch.
 *
 * Descriptive only: this names what to download through the existing Hub and under what terms.
 * Nothing here downloads anything, and the licence is carried as text because the difference
 * between Apache-2.0 and a community licence with a revenue cap is the difference between an
 * expansion we can sell and one we cannot.
 */
export interface GeneratorWeights {
  repoId: string;
  revision: string;
  /** SPDX id where there is one, otherwise the licence's own name. */
  licence: string;
  /** Plain words: what the licence actually permits. Shown before a download starts. */
  licenceNote: string;
  sizeBytes: number;
}

export interface GeneratorSpec {
  id: string;
  name: string;
  kind: GeneratorKind;
  adapter: GeneratorAdapter;
  /** One line for the picker: what this is good at, and what it is not. */
  note: string;
  capabilities: GeneratorCapabilities;
  /** Starting settings can be smaller than the backend’s supported maximum. */
  defaults?: { width: number; height: number; seconds: number; steps?: number; guidance?: number };
  weights?: GeneratorWeights;
}

/**
 * What the person configured for a generator on this machine.
 *
 * Separate from the spec because the spec ships with the expansion and the binding is local: the
 * endpoint, the unit name, whether it is switched on at all. An expansion update replaces specs
 * and must not disturb bindings.
 */
export interface GeneratorBinding {
  generatorId: string;
  enabled: boolean;
  /** `comfy`, `openai-video`, and `unit` once its service is up: where it is. */
  endpoint: string;
  /** `unit`: the user systemd unit to start on demand. */
  unit: string;
  /**
   * `comfy` only: the path to a ComfyUI API-format workflow this installation actually has nodes
   * for.
   *
   * Required rather than shipped, and that is a deliberate refusal. A graph we wrote would name
   * specific nodes, specific loaders and specific checkpoint filenames, and would break on a
   * ComfyUI a version either side of ours — producing an error from deep inside someone else's
   * node tree that reads as Antimatter being broken. Exporting a working graph as "API format"
   * is one menu item for anyone already running ComfyUI, and it is theirs, so it works.
   *
   * Placeholders substituted before submission: %prompt%, %negative%, %width%, %height%,
   * %frames%, %fps%, %seconds%, %seed%, %model%.
   */
  workflow: string;
  /** The model id to ask that endpoint for; blank means the endpoint's own default. */
  model: string;
  /**
   * The name of the credential, never the credential. Hosted endpoints need a key; a key in a
   * settings file that the renderer reads is a key in a log, a screenshot and a bug report.
   */
  credentialRef: string;
  /** Beholdd video: saved connection ID. Its URL and credential are resolved only in main. */
  sourceId?: string;
  /** Wan sampling settings. Omitted values use the runtime's tested defaults. */
  steps?: number;
  guidance?: number;
}

export const emptyBinding = (generatorId: string): GeneratorBinding => ({
  generatorId,
  enabled: false,
  endpoint: '',
  unit: '',
  workflow: '',
  model: '',
  credentialRef: '',
});

/** What is being asked for. Bounded, because a shot's prompt reaches a subprocess argument. */
export interface GeneratorRequest {
  generatorId: string;
  prompt: string;
  /** What to avoid, where the backend supports it. */
  negative: string;
  width: number;
  height: number;
  seconds: number;
  fps: number;
  /** Reserved for reference uploads; the current queue rejects these until an adapter supports them. */
  firstFrame?: string;
  /** Fixed for a reproducible take; absent means the backend picks and reports what it used. */
  seed?: number;
  /** Local sampler settings captured when the job is queued, not when it eventually starts. */
  steps?: number;
  guidance?: number;
}

export interface GeneratedVideoInfo {
  width: number;
  height: number;
  seconds: number;
  frames: number;
  fps: number;
  audio: boolean;
}

export type GeneratorJobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface GeneratorJob {
  id: string;
  /**
   * Where the finished media is going.
   *
   * Both null for a one-off: something asked for on its own, with no script, no shot and no
   * production behind it. That is not a degenerate case to be tolerated — it is most of what
   * anyone actually does with a video model, and a workbench that could only render things
   * belonging to a film would send people to a different tool for it and lose them there.
   */
  shotId: string | null;
  productionId: string | null;
  /** What this job is for, in a few words, so a queue of eight reads as a list rather than ids. */
  label: string;
  generatorId: string;
  state: GeneratorJobState;
  /** 0–1 where the backend reports it; -1 where it does not. */
  progress: number;
  /** Backend phase, especially while local weights are loading. */
  activity?: string;
  /** Actual output dimensions and timing, when the backend reports them. */
  outputInfo?: GeneratedVideoInfo;
  request: GeneratorRequest;
  /**
   * Where the finished media landed, once it has.
   *
   * Relative to the production's assets, or to the one-off library when there is no production,
   * for the reason take paths are relative: an absolute path dies the day the library moves.
   */
  outputPath: string | null;
  /** What the generator changed about the request to fit its own limits. */
  notes: string[];
  /** The seed actually used, which is the difference between a take you can repeat and one you cannot. */
  seed: number | null;
  error: string | null;
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export const PROMPT_LIMIT = 4_000;
/** Past this a request is a mistake, not an ambition: no open checkpoint renders ten minutes. */
export const MAX_SECONDS = 120;
export const MAX_EDGE = 4_096;

const str = (value: unknown, limit: number): string => (typeof value === 'string' ? value.trim().slice(0, limit) : '');
const clamp = (value: unknown, low: number, high: number, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.round(value), low), high);
};

export function normalizeRequest(value: unknown): GeneratorRequest | null {
  const source = (value && typeof value === 'object' ? value : null) as Partial<GeneratorRequest> | null;
  if (!source) return null;
  const generatorId = str(source.generatorId, 64);
  const prompt = str(source.prompt, PROMPT_LIMIT);
  if (!generatorId || !prompt) return null;
  const request: GeneratorRequest = {
    generatorId,
    prompt,
    negative: str(source.negative, PROMPT_LIMIT),
    // Multiples of 8: every one of these pipelines has a VAE stride, and a stray 1023 is either
    // rejected deep in the graph or silently rounded somewhere the person cannot see.
    width: clamp(source.width, 64, MAX_EDGE, 1280) & ~7,
    height: clamp(source.height, 64, MAX_EDGE, 720) & ~7,
    seconds: clamp(source.seconds, 1, MAX_SECONDS, 5),
    fps: clamp(source.fps, 1, 120, 24),
  };
  const firstFrame = str(source.firstFrame, 1024);
  if (firstFrame) request.firstFrame = firstFrame;
  if (typeof source.seed === 'number' && Number.isFinite(source.seed)) {
    // Magnitude first, then truncate: flooring a negative first rounds away from zero, so -7.9
    // would become 8 and a seed somebody wrote down would not reproduce their take.
    request.seed = Math.floor(Math.abs(source.seed)) % 2 ** 32;
  }
  if (typeof source.steps === 'number' && Number.isFinite(source.steps)) request.steps = clamp(source.steps, 1, 50, 20);
  if (typeof source.guidance === 'number' && Number.isFinite(source.guidance)) request.guidance = Math.min(10, Math.max(0, source.guidance));
  return request;
}

/**
 * Trim a request to what the generator can do, and say what was changed.
 *
 * Returns the notes rather than throwing: someone who asked for 2K from a 768p model wants the
 * render, and wants to be told it came out at 768p. Refusing outright would be correct and
 * useless.
 */
export function fitRequest(
  request: GeneratorRequest,
  capabilities: GeneratorCapabilities
): { request: GeneratorRequest; notes: string[] } {
  const notes: string[] = [];
  const fitted = { ...request };
  if (capabilities.resolutions?.length) {
    const aspect = fitted.width / fitted.height;
    const distance = (size: GeneratorResolution) => Math.abs(Math.log((size.width / size.height) / aspect));
    const selected = capabilities.resolutions.reduce((best, size) => distance(size) + 1e-12 < distance(best) ? size : best);
    if (fitted.width !== selected.width || fitted.height !== selected.height) {
      notes.push(`Rendered at ${selected.width}×${selected.height}: this generator uses fixed resolution presets.`);
      fitted.width = selected.width;
      fitted.height = selected.height;
    }
  } else if (fitted.width > capabilities.maxWidth || fitted.height > capabilities.maxHeight) {
    // Scaled rather than cropped: the framing is the person's, the resolution is the model's.
    const scale = Math.min(capabilities.maxWidth / fitted.width, capabilities.maxHeight / fitted.height);
    const width = Math.max(64, Math.floor((fitted.width * scale) / 8) * 8);
    const height = Math.max(64, Math.floor((fitted.height * scale) / 8) * 8);
    notes.push(`Rendered at ${width}×${height}: this generator tops out at ${capabilities.maxWidth}×${capabilities.maxHeight}.`);
    fitted.width = width;
    fitted.height = height;
  }
  if (fitted.seconds > capabilities.maxSeconds) {
    notes.push(`Shortened to ${capabilities.maxSeconds}s: this generator cannot make a longer clip in one pass.`);
    fitted.seconds = capabilities.maxSeconds;
  }
  if (fitted.fps !== capabilities.fps) {
    notes.push(`Rendered at ${capabilities.fps}fps, the rate this generator was trained at.`);
    fitted.fps = capabilities.fps;
  }
  if (fitted.firstFrame && !capabilities.imageToVideo) {
    notes.push('This generator cannot start from a still, so the reference frame was left out.');
    delete fitted.firstFrame;
  }
  return { request: fitted, notes };
}

export function normalizeBinding(value: unknown, generatorId: string): GeneratorBinding {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<GeneratorBinding>;
  return {
    generatorId,
    enabled: source.enabled === true,
    endpoint: str(source.endpoint, 512),
    unit: str(source.unit, 128),
    workflow: str(source.workflow, 1024),
    model: str(source.model, 256),
    credentialRef: str(source.credentialRef, 128),
    ...(source.sourceId ? { sourceId: str(source.sourceId, 128) } : {}),
    ...(typeof source.steps === 'number' && Number.isFinite(source.steps) ? { steps: clamp(source.steps, 1, 50, 20) } : {}),
    ...(typeof source.guidance === 'number' && Number.isFinite(source.guidance) ? { guidance: Math.min(10, Math.max(0, source.guidance)) } : {}),
  };
}

/**
 * Why a generator cannot be used right now, or null when it can.
 *
 * One function so the composer, the queue and the shot panel all refuse for the same reasons and
 * in the same words.
 */
export function bindingProblem(spec: GeneratorSpec, binding: GeneratorBinding | undefined): string | null {
  if (!binding || !binding.enabled) return `${spec.name} is not switched on. Set it up in this universe's settings.`;
  if (spec.adapter === 'beholdd-video') {
    if (!binding.sourceId) return `${spec.name} needs a saved Beholdd connection.`;
    return null; // Main resolves the saved connection; submission verifies its video model API.
  }
  if (spec.adapter === 'unit' && !binding.unit) return `${spec.name} has no service configured to start.`;
  if (spec.adapter === 'comfy' && !binding.workflow) {
    return `${spec.name} needs a ComfyUI workflow exported in API format. Antimatter does not ship one, because a graph written here would name nodes your ComfyUI may not have.`;
  }
  if (!binding.endpoint) return `${spec.name} has no endpoint configured.`;
  try {
    const url = new URL(binding.endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${spec.name}'s endpoint must be http or https.`;
  } catch {
    return `${spec.name}'s endpoint is not a valid address.`;
  }
  return null;
}

/**
 * What is asked of the queue.
 *
 * A shot or a one-off, and the difference is only where the result lands. Deliberately the same
 * call: two paths into a GPU queue is two sets of bugs about ordering and cancellation.
 */
export interface GeneratorOrder {
  generatorId: string;
  /** Absent for a one-off. Both must be present together or neither. */
  productionId?: string;
  shotId?: string;
  prompt: string;
  negative?: string;
  width?: number;
  height?: number;
  seconds?: number;
  seed?: number;
  /** For a one-off, what to call it; for a shot, its slug. Filled in by main when omitted. */
  label?: string;
}

/** A one-off that has finished: the library the quick-generate box fills. */
export interface OneOffTake {
  id: string;
  /** Relative to the one-off library. */
  path: string;
  label: string;
  prompt: string;
  seconds: number;
  width: number;
  height: number;
  seed: number | null;
  generatorId: string;
  at: string;
  audio?: boolean;
  notes?: string[];
}

export interface GeneratorQueueState {
  /** Ordered within this app session so delayed IPC replies cannot replace newer events. */
  revision: number;
  jobs: GeneratorJob[];
  /** The one-offs that have finished, newest first. */
  oneOffs: OneOffTake[];
}

/** Jobs that are still going to do something. */
export const isActiveJob = (job: GeneratorJob): boolean => job.state === 'queued' || job.state === 'running';

/** A short label from a prompt, for a queue row. */
export function labelFromPrompt(prompt: string, limit = 60): string {
  const line = prompt.trim().split(/\r?\n/)[0] ?? '';
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line || 'Untitled render';
}

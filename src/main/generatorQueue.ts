import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { writePrivateFileAtomic } from './privateState';
import {
  fitRequest,
  isActiveJob,
  labelFromPrompt,
  normalizeRequest,
  type GeneratedVideoInfo,
  type GeneratorBinding,
  type GeneratorJob,
  type GeneratorOrder,
  type GeneratorQueueState,
  type GeneratorRequest,
  type GeneratorSpec,
  type OneOffTake,
} from '../api/generators';

/**
 * The render queue.
 *
 * Jobs run serially to keep local resource use predictable. Hosted services may schedule their
 * own work differently; cancelling our request does not imply their job stopped.
 *
 * Jobs are persisted, for an unglamorous reason: a render is minutes long, so the queue outlives
 * any reason the person has to keep the window on it. A job found `running` at startup did not
 * survive the restart, and is marked failed saying so rather than sitting at 40% forever.
 *
 * Everything here is deliberately ignorant of what a production is. It is handed somewhere to put
 * the bytes and a callback to run when they arrive; Movie's documents are somebody else's
 * business. That is what makes a second universe's generators the same queue rather than a copy.
 */

const exec = promisify(execFile);

/** Polling interval while a backend works. A render is minutes; a second of latency is nothing. */
const POLL_MS = 1_500;
/** Past this a render is not slow, it is stuck, and nothing else can start behind it. */
const JOB_TIMEOUT_MS = 30 * 60_000;
// Local diffusion and CPU VAE decoding can legitimately take longer than a hosted request.
const LOCAL_JOB_TIMEOUT_MS = 2 * 60 * 60_000;
/** Enough history to see what happened this week without the file becoming a database. */
const JOB_HISTORY = 200;
const MAX_PENDING = 200;
const ONE_OFF_LIMIT = 500;
const MAX_STORE_BYTES = 8 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_MEDIA_BYTES = 512 * 1024 * 1024;

/** A unit name reaches a process argument, so it is strict rather than quoted. */
const UNIT_PATTERN = /^[A-Za-z0-9@._-]{1,128}\.service$/;

export interface QueueDeps {
  /** Where this job's bytes go. Absolute. */
  assetsDir(productionId: string): string;
  /** Where a one-off's bytes go. Absolute. */
  oneOffDir(): string;
  /** The spec and binding for a generator; throws with a readable reason when unusable. */
  resolve(generatorId: string): { spec: GeneratorSpec; binding: GeneratorBinding };
  /** Record a finished render against a shot. */
  addTake(productionId: string, shotId: string, take: Record<string, unknown>): void;
  /** Refuse missing or deleted destinations before spending GPU time and before attaching media. */
  validateDestination?(productionId: string, shotId: string): void;
  /** The queue changed. */
  notify(state: GeneratorQueueState): void;
  /** Test seams. Production uses the globals and the constants above. */
  fetch?: typeof globalThis.fetch;
  startUnit?(unit: string): Promise<void>;
  sourceCredential?(sourceId: string): string;
  prepareBeholdd?(binding: GeneratorBinding, signal: AbortSignal): Promise<void>;
  now?(): number;
  /** How often a working backend is asked how it is getting on. */
  pollMs?: number;
  /** Test seam for bounded transfer and timeout cases. */
  mediaLimitBytes?: number;
  jobTimeoutMs?: number;
}

interface RenderResult {
  bytes: Buffer;
  extension: string;
  seed: number | null;
  info?: GeneratedVideoInfo;
}

interface Store {
  version: 1;
  jobs: GeneratorJob[];
  oneOffs: OneOffTake[];
}

export class GeneratorQueue {
  private store: Store = { version: 1, jobs: [], oneOffs: [] };
  private running: { jobId: string; abort: AbortController } | null = null;
  private activeVideo: { sourceId: string; endpoint: string } | null = null;
  private drainWaiters = new Set<() => void>();
  private pumping = false;
  private stopped = false;
  private revision = 0;
  private loadError: string | null = null;

  constructor(private readonly storePath: string, private readonly deps: QueueDeps) {
    this.load();
  }

  private now = () => (this.deps.now ? this.deps.now() : Date.now());
  // A getter, not a field: a field initializer runs before the constructor's parameter property
  // is assigned, so `this.deps` is still undefined at that point.
  private get pollMs(): number { return this.deps.pollMs ?? POLL_MS; }
  private fetch = (...args: Parameters<typeof globalThis.fetch>) =>
    (this.deps.fetch ?? globalThis.fetch)(...args);

  // ------------------------------------------------------------------ persistence

  private load(): void {
    if (!existsSync(this.storePath)) return;
    try {
      const parsed: unknown = JSON.parse(readBoundedFile(this.storePath, MAX_STORE_BYTES).toString('utf8'));
      const source = (parsed && typeof parsed === 'object' ? parsed : {}) as Partial<Store>;
      if (source.version !== 1 || !Array.isArray(source.jobs) || !Array.isArray(source.oneOffs)) {
        throw new Error('Unsupported render queue format.');
      }
      this.store = {
        version: 1,
        jobs: uniqueRecords(source.jobs.slice(0, JOB_HISTORY + MAX_PENDING).map(parseJob).filter((job): job is GeneratorJob => job !== null)),
        oneOffs: uniqueRecords(source.oneOffs.slice(0, ONE_OFF_LIMIT).map(parseOneOff).filter((take): take is OneOffTake => take !== null)),
      };
    } catch (error) {
      // A queue nobody can parse is an empty queue. Losing the history of finished renders costs
      // nothing; the media they produced is still on disk and still in the production.
      console.error('[generators] unreadable queue, starting empty:', error);
      this.store = { version: 1, jobs: [], oneOffs: [] };
      this.loadError = 'The saved render queue could not be read. Preserve or repair its file before starting another render.';
      return;
    }
    // Anything that was running when the process ended did not survive it. Saying so is the
    // whole point: a job stuck at "running" forever is indistinguishable from a hung backend.
    for (const job of this.store.jobs) {
      if (job.state === 'running') {
        job.state = 'failed';
        job.error = 'Antimatter restarted while this render was going; it did not finish.';
        job.finishedAt = this.now();
      } else if (job.state === 'queued') {
        job.state = 'cancelled';
        job.error = 'Antimatter restarted before this render started.';
        job.finishedAt = this.now();
      }
    }
    this.save();
  }

  private save(): boolean {
    if (this.loadError) return false;
    try {
      mkdirSync(join(this.storePath, '..'), { recursive: true });
      writePrivateFileAtomic(this.storePath, `${JSON.stringify(this.store, null, 2)}\n`);
      return true;
    } catch (error) {
      // Enqueue and one-off completion fail visibly; progress can still be reported in memory.
      console.error('[generators] the queue could not be saved:', error);
      return false;
    }
  }

  private changed(): void {
    let finished = 0;
    this.store.jobs = this.store.jobs.filter((job) => isActiveJob(job) || ++finished <= JOB_HISTORY);
    this.save();
    this.notify();
  }

  private notify(): void {
    this.revision++;
    try {
      this.deps.notify(this.state());
    } catch (error) {
      console.error('[generators] a queue listener threw:', error);
    }
  }

  state(): GeneratorQueueState {
    return structuredClone({ revision: this.revision, jobs: this.store.jobs, oneOffs: this.store.oneOffs });
  }

  busy(): boolean {
    return this.running !== null || this.store.jobs.some(isActiveJob);
  }

  /** The server this running video owns work on, including bounded cancellation cleanup. */
  activeBeholddSource(): { sourceId: string; endpoint: string } | null {
    return this.activeVideo ? { ...this.activeVideo } : null;
  }

  getOneOff(takeId: unknown): OneOffTake | null {
    const take = this.store.oneOffs.find((entry) => entry.id === takeId);
    return take ? structuredClone(take) : null;
  }

  // ------------------------------------------------------------------ the public surface

  /**
   * Put a render on the queue.
   *
   * The request is fitted to what the generator can actually do before it is queued, and the
   * notes from that are carried on the job — so somebody who asked for 2K and is getting 720p
   * finds that out now, next to the thing they asked for, rather than when the file arrives.
   */
  enqueue(order: unknown): GeneratorJob {
    if (this.stopped) throw new Error('The render queue is shutting down. Reopen Antimatter before rendering.');
    if (this.loadError) throw new Error(this.loadError);
    if (this.store.jobs.filter(isActiveJob).length >= MAX_PENDING) {
      throw new Error(`The queue already has ${MAX_PENDING} active renders. Let some finish or cancel them first.`);
    }
    if (this.store.oneOffs.length + this.store.jobs.filter((job) => isActiveJob(job) && !job.productionId).length >= ONE_OFF_LIMIT
      && !(order && typeof order === 'object' && (order as Partial<GeneratorOrder>).productionId)) {
      throw new Error(`The one-off library is full (${ONE_OFF_LIMIT} clips). Remove a clip before rendering another.`);
    }
    const input = (order && typeof order === 'object' ? order : {}) as Partial<GeneratorOrder>;
    if ('firstFrame' in input && input.firstFrame !== undefined && input.firstFrame !== null && input.firstFrame !== '') {
      throw new Error('Reference images are not supported by the video adapters yet.');
    }
    const generatorId = typeof input.generatorId === 'string' ? input.generatorId : '';
    const { spec, binding } = this.deps.resolve(generatorId);

    const productionId = typeof input.productionId === 'string' && input.productionId ? input.productionId : null;
    const shotId = typeof input.shotId === 'string' && input.shotId ? input.shotId : null;
    // Half a destination is worse than none: the bytes would land somewhere nothing points at.
    if ((productionId === null) !== (shotId === null)) {
      throw new Error('A render is either for a shot in a production or a one-off, not half of each.');
    }
    if (productionId && shotId) {
      if (!validId(productionId) || !validId(shotId)) throw new Error('Invalid production or shot id.');
      this.deps.validateDestination?.(productionId, shotId);
    }

    const asked = normalizeRequest({
      generatorId,
      prompt: input.prompt,
      negative: input.negative,
      width: input.width ?? spec.defaults?.width ?? spec.capabilities.maxWidth,
      height: input.height ?? spec.defaults?.height ?? spec.capabilities.maxHeight,
      seconds: input.seconds ?? spec.defaults?.seconds ?? Math.min(5, spec.capabilities.maxSeconds),
      fps: spec.capabilities.fps,
      seed: input.seed,
      ...(spec.adapter === 'beholdd-video' ? {
        steps: binding.steps ?? spec.defaults?.steps ?? 20,
        guidance: binding.guidance ?? spec.defaults?.guidance ?? 1,
      } : {}),
    });
    if (!asked) throw new Error('A render needs a prompt.');
    const official = spec.adapter !== 'comfy' && spec.adapter !== 'beholdd-video' && new URL(base(binding.endpoint)).hostname === 'api.openai.com';
    const { request, notes } = official ? { request: { ...asked }, notes: [] as string[] } : fitRequest(asked, spec.capabilities);
    if (spec.adapter === 'beholdd-video') notes.push(`Wan sampling: ${request.steps} steps, guidance ${request.guidance}.`);
    if (spec.adapter !== 'comfy' && spec.adapter !== 'beholdd-video') {
      if (request.seed !== undefined) notes.push('This video endpoint does not support a seed; the render cannot use the requested seed.');
      if (request.negative) notes.push('This video endpoint does not support a negative prompt; it was left out.');
      delete request.seed;
      request.negative = '';
      fitOfficialVideo(request, binding, notes);
      credential(binding.credentialRef);
    }

    const job: GeneratorJob = {
      id: `job-${this.now().toString(36)}-${randomUUID()}`,
      shotId,
      productionId,
      label: (typeof input.label === 'string' && input.label.trim().slice(0, 80)) || labelFromPrompt(request.prompt),
      generatorId: spec.id,
      state: 'queued',
      progress: -1,
      request,
      outputPath: null,
      notes,
      seed: null,
      error: null,
      queuedAt: this.now(),
      startedAt: null,
      finishedAt: null,
    };
    const previous = this.store.jobs;
    this.store.jobs = [job, ...previous.filter(isActiveJob), ...previous.filter((entry) => !isActiveJob(entry)).slice(0, JOB_HISTORY)];
    if (!this.save()) {
      this.store.jobs = previous;
      throw new Error('Could not save the render queue. No new render was started.');
    }
    this.notify();
    void this.pump();
    return structuredClone(job);
  }

  /**
   * Stop a render.
   *
   * A queued job simply never starts. A running one has its request aborted — which stops
   * Antimatter waiting, and stops it writing the result, but cannot reach into somebody else's
   * ComfyUI and free the GPU. The job says as much rather than claiming more than it did.
   */
  cancel(jobId: unknown): GeneratorQueueState {
    const id = typeof jobId === 'string' ? jobId : '';
    const job = this.store.jobs.find((entry) => entry.id === id);
    if (!job || !isActiveJob(job)) return this.state();
    if (this.running?.jobId === id) {
      this.running.abort.abort();
      job.error = 'Cancelled. The backend may still be finishing this render on its own.';
    } else {
      job.error = 'Cancelled before it started.';
    }
    job.state = 'cancelled';
    job.finishedAt = this.now();
    this.changed();
    return this.state();
  }

  cancelProduction(productionId: string): GeneratorQueueState {
    for (const job of [...this.store.jobs]) {
      if (job.productionId === productionId && isActiveJob(job)) this.cancel(job.id);
    }
    return this.state();
  }

  /** Forget finished jobs. The media they made is untouched; this is only the list. */
  clearFinished(): GeneratorQueueState {
    this.store.jobs = this.store.jobs.filter(isActiveJob);
    this.changed();
    return this.state();
  }

  /** Delete a one-off and its file. The one place a one-off is actually destroyed. */
  removeOneOff(takeId: unknown): GeneratorQueueState {
    const id = typeof takeId === 'string' ? takeId : '';
    const take = this.store.oneOffs.find((entry) => entry.id === id);
    if (!take) return this.state();
    const directory = safeDirectory(this.deps.oneOffDir(), false);
    if (!safeFileName(take.path)) throw new Error('Invalid one-off media path.');
    rmSync(join(directory, take.path), { force: true });
    this.store.oneOffs = this.store.oneOffs.filter((entry) => entry.id !== id);
    this.changed();
    return this.state();
  }

  /** Stop this queue permanently; shutdown must never submit the next queued request. */
  stop(): void {
    this.stopped = true;
    this.running?.abort.abort();
    for (const job of this.store.jobs) {
      if (isActiveJob(job)) {
        job.state = 'cancelled';
        job.error = 'Antimatter stopped before this render finished.';
        job.finishedAt = this.now();
      }
    }
    this.changed();
  }

  /** Hold explicit app quit for job-specific remote cancellation, without stopping the server. */
  stopAndDrain(timeoutMs = 6_000): Promise<boolean> {
    this.stop();
    if (!this.pumping && !this.running) return Promise.resolve(true);
    return new Promise((resolve) => {
      const drained = () => {
        clearTimeout(timer);
        this.drainWaiters.delete(drained);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.drainWaiters.delete(drained);
        resolve(false);
      }, Math.max(0, Number.isFinite(timeoutMs) ? timeoutMs : 6_000));
      this.drainWaiters.add(drained);
    });
  }

  // ------------------------------------------------------------------ the pump

  private async pump(): Promise<void> {
    if (this.pumping || this.stopped) return;
    this.pumping = true;
    try {
      while (!this.stopped) {
        // Oldest first: the list is newest-first for reading, but a queue is a queue.
        const next = [...this.store.jobs].reverse().find((job) => job.state === 'queued');
        if (!next) return;
        await this.run(next);
      }
    } finally {
      this.pumping = false;
      this.running = null;
      for (const drained of this.drainWaiters) drained();
    }
  }

  private async run(job: GeneratorJob): Promise<void> {
    const abort = new AbortController();
    this.running = { jobId: job.id, abort };
    job.state = 'running';
    job.startedAt = this.now();
    job.progress = -1;
    this.changed();

    let timer: ReturnType<typeof setTimeout> | undefined;
    let written: string | null = null;
    let attached = false;
    let secret = '';
    try {
      if (job.productionId && job.shotId) this.deps.validateDestination?.(job.productionId, job.shotId);
      const { spec, binding } = this.deps.resolve(job.generatorId);
      if (spec.adapter === 'beholdd-video') {
        this.activeVideo = { sourceId: binding.sourceId ?? '', endpoint: binding.endpoint };
      }
      timer = setTimeout(() => abort.abort(), this.deps.jobTimeoutMs ?? (spec.adapter === 'beholdd-video' ? LOCAL_JOB_TIMEOUT_MS : JOB_TIMEOUT_MS));
      if (spec.adapter === 'beholdd-video') secret = this.deps.sourceCredential?.(binding.sourceId ?? '') ?? '';
      else if (spec.adapter !== 'comfy') secret = credential(binding.credentialRef);
      const result = await this.render(spec, binding, job, abort.signal, secret);

      // Cancelled while the bytes were in flight: the result is dropped rather than written,
      // because a take appearing after someone pressed cancel is the worst of both.
      if (wasCancelled(job) || this.stopped) return;
      abort.signal.throwIfAborted();
      if (job.productionId && job.shotId) this.deps.validateDestination?.(job.productionId, job.shotId);

      const directory = safeDirectory(job.productionId ? this.deps.assetsDir(job.productionId) : this.deps.oneOffDir(), true);
      const name = `${job.id}.${result.extension}`;
      if (!safeFileName(name)) throw new Error('The backend returned an unsupported media filename.');
      const output = join(directory, name);
      writeMediaAtomic(output, result.bytes);
      written = output;

      job.seed = result.seed;
      job.outputInfo = result.info;
      const media = result.info ?? { ...job.request, audio: spec.capabilities.audio };

      if (job.productionId && job.shotId) {
        this.deps.addTake(job.productionId, job.shotId, {
          id: `take-${job.id.slice(4)}`,
          path: name,
          // Native services report measured output; generic adapters retain requested values.
          seconds: media.seconds,
          width: media.width,
          height: media.height,
          audio: media.audio,
          prompt: job.request.prompt,
          ...(job.seed === null ? {} : { seed: job.seed }),
          generatorId: spec.id,
          author: { kind: 'generator', name: spec.name },
          at: new Date(this.now()).toISOString(),
          ...(job.notes.length ? { notes: job.notes } : {}),
        });
        attached = true;
      } else {
        if (this.store.oneOffs.length >= ONE_OFF_LIMIT) throw new Error('The one-off library is full.');
        const previous = this.store.oneOffs;
        this.store.oneOffs = [
          {
            id: job.id,
            path: name,
            label: job.label,
            prompt: job.request.prompt,
            seconds: media.seconds,
            width: media.width,
            height: media.height,
            seed: job.seed,
            generatorId: spec.id,
            at: new Date(this.now()).toISOString(),
            audio: media.audio,
            notes: [...job.notes],
          },
          ...this.store.oneOffs,
        ];
        if (!this.save()) {
          this.store.oneOffs = previous;
          throw new Error('The finished render could not be saved to the library.');
        }
        attached = true;
      }
      job.outputPath = name;
      job.state = 'done';
      job.progress = 1;
      job.finishedAt = this.now();
    } catch (error) {
      let cleanupError = '';
      if (written && !attached) {
        try { rmSync(written, { force: true }); }
        catch { cleanupError = ` The incomplete file ${basename(written)} could not be removed.`; }
      }
      if (!wasCancelled(job)) {
        job.state = 'failed';
        job.finishedAt = this.now();
        const detail = reason(error, abort.signal.aborted) + cleanupError;
        job.error = this.stopped ? 'Antimatter stopped before this render finished.' : clip(secret ? detail.split(secret).join('[redacted]') : detail, 1000);
      }
    } finally {
      clearTimeout(timer);
      this.activeVideo = null;
      this.running = null;
      this.changed();
    }
  }

  private progress(job: GeneratorJob, value: number): void {
    if (wasCancelled(job) || this.stopped || !Number.isFinite(value)) return;
    const next = Math.max(-1, Math.min(1, value));
    if (Math.abs(next - job.progress) < 0.01) return;
    job.progress = next;
    this.changed();
  }

  // ------------------------------------------------------------------ adapters

  private async render(
    spec: GeneratorSpec,
    binding: GeneratorBinding,
    job: GeneratorJob,
    signal: AbortSignal,
    sourceKey: string
  ): Promise<RenderResult> {
    if (spec.adapter === 'beholdd-video') {
      await this.deps.prepareBeholdd?.(binding, signal);
      // The endpoint and credential were resolved together before startup awaited anything.
      // A connection edited during startup must never send its replacement key to the old URL.
      return this.openAiVideo(binding, job, signal, true, sourceKey, spec.defaults);
    }
    if (spec.adapter === 'unit') {
      await this.ensureUnit(binding, signal);
      return this.openAiVideo(binding, job, signal);
    }
    if (spec.adapter === 'openai-video') return this.openAiVideo(binding, job, signal);
    return this.comfy(binding, job, signal);
  }

  /**
   * Start the configured local service, if it is not already up.
   *
   * `systemctl --user start` is idempotent, so this is simply called before every job rather
   * than tracked — tracking it would mean Antimatter's idea of whether the service is running
   * disagreeing with systemd's the first time anyone touches it from a terminal.
   */
  private async ensureUnit(binding: GeneratorBinding, signal: AbortSignal): Promise<void> {
    const key = credential(binding.credentialRef);
    const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
    if (this.deps.startUnit) {
      await this.deps.startUnit(binding.unit);
    } else {
      if (!UNIT_PATTERN.test(binding.unit)) throw new Error(`"${binding.unit}" is not a systemd unit name.`);
      try {
        await exec('systemctl', ['--user', 'start', binding.unit], { timeout: 30_000, signal });
      } catch (error) {
        throw new Error(`${binding.unit} would not start: ${message(error)}`);
      }
    }
    // Started is not ready: a diffusion runtime loads several gigabytes before it answers.
    const deadline = this.now() + 120_000;
    for (;;) {
      if (signal.aborted) throw new Error('Cancelled.');
      let status = 0;
      try {
        const probe = await this.fetch(`${base(binding.endpoint)}/models`, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]), redirect: 'error' });
        status = probe.status;
        await probe.body?.cancel();
        if (probe.ok) return;
      } catch {
        // Not up yet. A connection refused here is expected, not an error to report.
      }
      if (status === 401 || status === 403) throw new Error('The local video service rejected its configured credential.');
      if (this.now() > deadline) throw new Error(`${binding.unit} started but never answered at ${binding.endpoint}.`);
      await delay(this.pollMs, signal);
    }
  }

  /**
   * An OpenAI-shaped video endpoint: create, poll, fetch the content.
   *
   * Field names follow that shape. When a backend disagrees, the body of its reply is put in the
   * error — a mismatch that reports only "request failed" is a mismatch nobody can fix.
   */
  private async openAiVideo(
    binding: GeneratorBinding,
    job: GeneratorJob,
    signal: AbortSignal,
    native = false,
    sourceKey = '',
    defaults?: GeneratorSpec['defaults']
  ): Promise<RenderResult> {
    const root = base(binding.endpoint);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const key = native ? sourceKey : credential(binding.credentialRef);
    if (key) { headers.authorization = `Bearer ${key}`; }
    if (native) {
      let available: Record<string, unknown>;
      try { available = await this.json(`${root}/videos/models`, { headers, signal }, 'checking Beholdd video support'); }
      catch (error) { throw new Error(`Beholdd video support is unavailable. Configure Wan on a Beholdd build with video support. ${message(error)}`); }
      const model = Array.isArray(available.data) ? available.data.find((item: unknown) => !!item && typeof item === 'object' && (item as { id?: string }).id === binding.model) as { available?: boolean; reason?: string } | undefined : undefined;
      if (!model || model.available === false) throw new Error(model?.reason || 'The selected Beholdd server has no available Wan 2.2 model. Configure its video runtime first.');
    }
    let remoteId: string | null = null;
    let remoteFinished = false;
    try {
      let response = await this.json(`${root}/videos`, {
        method: 'POST', headers, signal,
        body: JSON.stringify({
          ...(binding.model ? { model: binding.model } : {}),
          prompt: job.request.prompt,
          seconds: String(job.request.seconds),
          size: `${job.request.width}x${job.request.height}`,
          ...(native ? {
            fps: job.request.fps,
            steps: job.request.steps ?? binding.steps ?? defaults?.steps ?? 20,
            guidance: job.request.guidance ?? binding.guidance ?? defaults?.guidance ?? 1,
            ...(job.request.seed === undefined ? {} : { seed: job.request.seed }),
            ...(job.request.negative ? { negative_prompt: job.request.negative } : {}),
          } : {}),
        }),
      }, 'starting the render');
      remoteId = typeof response.id === 'string' && response.id.length <= 256 ? response.id : null;
      if (!remoteId) { throw new Error(`That endpoint accepted the render but did not identify its job: ${clip(JSON.stringify(response))}`); }
      const deadline = this.now() + (native ? LOCAL_JOB_TIMEOUT_MS : JOB_TIMEOUT_MS);
      for (;;) {
        signal.throwIfAborted();
        const status = typeof response.status === 'string' ? response.status : 'queued';
        if (native) {
          const activity = videoActivity(response.phase);
          if (job.activity !== activity) { job.activity = activity; this.changed(); }
        }
        if (typeof response.progress === 'number') { this.progress(job, response.progress / 100); }
        if (status === 'completed') { remoteFinished = true; break; }
        if (status === 'failed' || status === 'cancelled') {
          remoteFinished = true;
          const error = response.error as { message?: unknown } | undefined;
          const detail = typeof error?.message === 'string' ? ` ${clip(error.message, 800)}` : '';
          throw new Error(`The endpoint reported the render ${status}.${detail}`);
        }
        if (this.now() > deadline) { throw new Error('The endpoint never finished this render.'); }
        await delay(this.pollMs, signal);
        response = await this.json(`${root}/videos/${encodeURIComponent(remoteId)}`, { headers, signal }, 'checking the render');
      }
      const info = native ? parseVideoInfo(response.output) : undefined;
      if (native && !info) { throw new Error('Beholdd returned invalid video output metadata.'); }
      const reported = response.output as { seed?: unknown } | undefined;
      const seed = native && typeof reported?.seed === 'number' && Number.isSafeInteger(reported.seed)
        && reported.seed >= 0 && reported.seed < 2 ** 32 ? reported.seed : null;
      if (native) { job.notes = [...new Set([...job.notes, ...stringNotes(response.notes)])]; }
      const content = await this.fetch(`${root}/videos/${encodeURIComponent(remoteId)}/content`, { headers, signal, redirect: 'error' });
      if (!content.ok) {
        await content.body?.cancel();
        throw new Error(`The finished render could not be downloaded (${content.status}).`);
      }
      let extension: string;
      try { extension = extensionFor(content.headers.get('content-type')); }
      catch (error) { await content.body?.cancel(); throw error; }
      const bytes = await readResponse(content, this.deps.mediaLimitBytes ?? MAX_MEDIA_BYTES, signal);
      if (!bytes.length) { throw new Error('The endpoint returned an empty file.'); }
      return { bytes, extension, seed, info };
    } finally {
      // A polling/transport failure abandons our job just as cancellation does. Stop that
      // submitted job before advancing the queue; never interrupt another client's renders.
      // A terminal server result needs no cancellation, even if its download later fails.
      if (native && remoteId && !remoteFinished) {
        try {
          const cancellation = await this.fetch(`${root}/videos/${encodeURIComponent(remoteId)}`, {
            method: 'DELETE', headers, signal: AbortSignal.timeout(5_000), redirect: 'error',
          });
          await cancellation.body?.cancel();
        } catch { /* The local cancellation still prevents attaching late media. */ }
      }
    }
  }

  /**
   * ComfyUI: submit the person's own workflow, poll history, fetch the output.
   *
   * The workflow is theirs, exported from their ComfyUI in API format, because a graph written
   * here would name nodes and checkpoint filenames their installation may not have — and would
   * fail from deep inside someone else's node tree in a way that reads as Antimatter being
   * broken. Placeholders are substituted structurally rather than by string replacement on the
   * file, so a prompt containing a quote cannot produce invalid JSON.
   */
  private async comfy(
    binding: GeneratorBinding,
    job: GeneratorJob,
    signal: AbortSignal
  ): Promise<RenderResult> {
    const root = base(binding.endpoint);
    const seed = job.request.seed ?? Math.floor(Math.random() * 2 ** 31);
    const prepared = prepareWorkflow(binding.workflow, { ...job.request, seed }, binding.model);
    const graph = prepared.graph;
    const actualSeed = prepared.inputs.has('seed') ? seed : null;
    job.seed = actualSeed;
    if (actualSeed === null) {
      job.notes.push('This workflow has no %seed% input. Its seed is unknown; any requested seed was not applied.');
    }
    if (job.request.negative && !prepared.inputs.has('negative')) {
      job.notes.push('This workflow has no %negative% input. The requested negative prompt was not applied.');
    }
    const unbound: string[] = [];
    if (!prepared.inputs.has('width')) unbound.push('width');
    if (!prepared.inputs.has('height')) unbound.push('height');
    if (!prepared.inputs.has('seconds') && !prepared.inputs.has('frames')) unbound.push('duration');
    if (!prepared.inputs.has('fps')) unbound.push('frame rate');
    if (unbound.length) job.notes.push(`The workflow controls ${unbound.join(', ')}; those requested settings were not applied.`);
    this.changed();
    const clientId = randomUUID();

    const queued = await this.json(
      `${root}/prompt`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal,
        body: JSON.stringify({ prompt: graph, client_id: clientId }),
      },
      'submitting the workflow'
    );
    const promptId = typeof queued.prompt_id === 'string' ? queued.prompt_id : '';
    if (!promptId) {
      // ComfyUI reports a graph it cannot run as a structured `error`/`node_errors` pair, and
      // that detail is the only way to find out which node is missing.
      throw new Error(`ComfyUI would not run that workflow: ${clip(JSON.stringify(queued))}`);
    }

    const deadline = this.now() + JOB_TIMEOUT_MS;
    for (;;) {
      if (signal.aborted) throw new Error('Cancelled.');
      if (this.now() > deadline) throw new Error('ComfyUI never finished this render.');
      await delay(this.pollMs, signal);
      const history = await this.json(`${root}/history/${encodeURIComponent(promptId)}`, { signal }, 'checking the render');
      const entry = (history as Record<string, unknown>)[promptId] as Record<string, unknown> | undefined;
      if (!entry) continue;

      const status = (entry.status ?? {}) as { status_str?: string; completed?: boolean };
      if (status.status_str === 'error') throw new Error(`ComfyUI reported an error running the workflow: ${clip(JSON.stringify(entry.status))}`);
      if (!status.completed && status.status_str !== 'success') continue;

      const file = firstOutput(entry.outputs);
      if (!file) throw new Error('ComfyUI finished but produced no file. Check that the workflow ends in a save node.');
      const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
      const content = await this.fetch(`${root}/view?${query.toString()}`, { signal, redirect: 'error' });
      if (!content.ok) {
        await content.body?.cancel();
        throw new Error(`The finished render could not be downloaded from ComfyUI (${content.status}).`);
      }
      const extension = videoExtension(file.filename);
      if (!extension) { await content.body?.cancel(); throw new Error('ComfyUI did not return a supported video file.'); }
      const type = content.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (type && type !== 'application/octet-stream' && !type.startsWith('video/')) {
        await content.body?.cancel(); throw new Error('ComfyUI returned a non-video response for its saved clip.');
      }
      const bytes = await readResponse(content, this.deps.mediaLimitBytes ?? MAX_MEDIA_BYTES, signal);
      if (!bytes.length) throw new Error('ComfyUI returned an empty file.');
      return { bytes, extension, seed: actualSeed };
    }
  }

  /** A JSON request whose failures say what was being attempted and what came back. */
  private async json(url: string, init: RequestInit, what: string): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetch(url, { ...init, redirect: 'error' });
    } catch (error) {
      throw new Error(redact(`${what} could not reach the endpoint: ${message(error)}`, init.headers));
    }
    const text = redact((await readResponse(response, MAX_JSON_BYTES, init.signal ?? undefined)).toString('utf8'), init.headers);
    if (!response.ok) throw new Error(`${what} failed (${response.status}): ${clip(text)}`);
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      throw new Error(`${what} returned something that is not JSON: ${clip(text)}`);
    }
  }
}

// ---------------------------------------------------------------------------- helpers

const base = (endpoint: string): string => {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an http or https endpoint without credentials, a query, or a fragment.');
  }
  return url.toString().replace(/\/+$/, '');
};

function parseVideoInfo(value: unknown): GeneratedVideoInfo | undefined {
  if (!value || typeof value !== 'object') { return undefined; }
  const info = value as Partial<GeneratedVideoInfo>;
  if (![info.width, info.height, info.frames, info.fps].every((number) => typeof number === 'number' && Number.isInteger(number) && number > 0)
    || info.width! > 4096 || info.height! > 4096 || info.frames! > 14401 || info.fps! > 120
    || typeof info.seconds !== 'number' || !Number.isFinite(info.seconds) || info.seconds <= 0 || info.seconds > 121) {
    return undefined;
  }
  return { width: info.width!, height: info.height!, frames: info.frames!, fps: info.fps!, seconds: info.seconds, audio: info.audio === true };
}

function videoActivity(phase: unknown): string {
  switch (phase) {
    case 'loading': return 'Loading Wan 2.2';
    case 'generating': return 'Generating frames';
    case 'decoding': return 'Decoding frames';
    case 'exporting': return 'Saving video';
    case 'completed': return 'Video ready';
    default: return 'Waiting for Beholdd';
  }
}

const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
const safeFileName = (value: unknown): value is string => typeof value === 'string'
  && /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/.test(value) && basename(value) === value;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const textValue = (value: unknown, maximum: number): string => typeof value === 'string' ? value.slice(0, maximum) : '';
const nullableTime = (value: unknown): number | null => finite(value) && value >= 0 ? value : null;
const stringNotes = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, 20).map((entry) => entry.slice(0, 500)) : [];

function uniqueRecords<T extends { id: string }>(records: T[]): T[] {
  const seen = new Set<string>();
  return records.filter((record) => { if (seen.has(record.id)) return false; seen.add(record.id); return true; });
}

function parseJob(value: unknown): GeneratorJob | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const job = value as Partial<GeneratorJob>;
  const request = normalizeRequest(job.request);
  if (!validId(job.id) || !validId(job.generatorId) || !request || request.generatorId !== job.generatorId
    || !['queued', 'running', 'done', 'failed', 'cancelled'].includes(job.state ?? '')) return null;
  const productionId = job.productionId === null ? null : validId(job.productionId) ? job.productionId : undefined;
  const shotId = job.shotId === null ? null : validId(job.shotId) ? job.shotId : undefined;
  if (productionId === undefined || shotId === undefined || (productionId === null) !== (shotId === null)) return null;
  return {
    id: job.id, generatorId: job.generatorId, productionId, shotId, request,
    label: textValue(job.label, 80) || labelFromPrompt(request.prompt), state: job.state!,
    progress: finite(job.progress) ? Math.max(-1, Math.min(1, job.progress)) : -1,
    outputPath: safeFileName(job.outputPath) ? job.outputPath : null,
    outputInfo: parseVideoInfo(job.outputInfo),
    ...(typeof job.activity === 'string' ? { activity: job.activity.slice(0, 100) } : {}),
    notes: stringNotes(job.notes), seed: finite(job.seed) ? job.seed : null,
    error: typeof job.error === 'string' ? job.error.slice(0, 1000) : null,
    queuedAt: nullableTime(job.queuedAt) ?? 0, startedAt: nullableTime(job.startedAt), finishedAt: nullableTime(job.finishedAt),
  };
}

function parseOneOff(value: unknown): OneOffTake | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const take = value as Partial<OneOffTake>;
  if (!validId(take.id) || !safeFileName(take.path) || !validId(take.generatorId)
    || !finite(take.seconds) || take.seconds <= 0 || !finite(take.width) || take.width < 1
    || !finite(take.height) || take.height < 1) return null;
  return {
    id: take.id, path: take.path, generatorId: take.generatorId,
    label: textValue(take.label, 80) || 'Untitled render', prompt: textValue(take.prompt, 4000),
    seconds: take.seconds, width: take.width, height: take.height,
    seed: finite(take.seed) ? take.seed : null, at: textValue(take.at, 64),
    audio: take.audio === true, notes: stringNotes(take.notes),
  };
}

function readBoundedFile(path: string, maximum: number): Buffer {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > maximum) throw new Error('The file is not a bounded regular file.');
    const bytes = Buffer.alloc(Math.min(stat.size + 1, maximum + 1));
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(descriptor, bytes, offset, bytes.length - offset, null);
      if (!read) break;
      offset += read;
    }
    if (offset > stat.size || offset > maximum) throw new Error('The file changed or exceeds its size limit.');
    return bytes.subarray(0, offset);
  } finally { closeSync(descriptor); }
}

function safeDirectory(directory: string, create: boolean): string {
  if (!isAbsolute(directory)) throw new Error('The media library must use an absolute directory.');
  const canonical = resolve(directory);
  const root = parse(canonical).root;
  let current = root;
  for (const segment of canonical.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, segment);
    let stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) {
      if (!create) return canonical;
      mkdirSync(current, { mode: 0o700 });
      stat = lstatSync(current);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The media library cannot be a symbolic link.');
  }
  if (!lstatSync(canonical).isDirectory() || realpathSync(canonical) !== canonical) {
    throw new Error('The media library cannot be a symbolic link.');
  }
  return canonical;
}

/** Publish a complete file exclusively; a collision never replaces an existing take. */
function writeMediaAtomic(file: string, bytes: Buffer): void {
  const temporary = join(dirname(file), `.${basename(file)}.${randomUUID()}.partial`);
  let descriptor: number | undefined;
  try {
    descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(descriptor, bytes);
    fsyncSync(descriptor);
    closeSync(descriptor); descriptor = undefined;
    linkSync(temporary, file);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temporary, { force: true });
  }
}

async function readResponse(response: Response, maximum: number, signal?: AbortSignal): Promise<Buffer> {
  const length = response.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > maximum) {
    await response.body?.cancel();
    throw new Error(`The response exceeds the ${maximum.toLocaleString()}-byte transfer limit.`);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maximum) throw new Error(`The response exceeds the ${maximum.toLocaleString()}-byte transfer limit.`);
      chunks.push(Buffer.from(chunk.value));
    }
    return Buffer.concat(chunks, size);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

function redact(text: string, headers: HeadersInit | undefined): string {
  const authorization = new Headers(headers).get('authorization');
  const key = authorization?.replace(/^Bearer\s+/i, '');
  return key ? text.split(key).join('[redacted]') : text;
}

function fitOfficialVideo(request: GeneratorRequest, binding: GeneratorBinding, notes: string[]): void {
  const url = new URL(base(binding.endpoint));
  if (url.hostname !== 'api.openai.com') return;
  if (!credential(binding.credentialRef)) throw new Error('Choose a credential environment variable before using this video endpoint.');
  const seconds = [4, 8, 12].find((value) => value >= request.seconds) ?? 12;
  if (request.seconds !== seconds) notes.push(`Duration changed to ${seconds}s, a duration this endpoint supports.`);
  request.seconds = seconds;
  const portrait = request.height > request.width;
  const width = portrait ? 720 : 1280;
  const height = portrait ? 1280 : 720;
  if (request.width !== width || request.height !== height) notes.push(`Size changed to ${width}×${height}, a size this endpoint supports.`);
  request.width = width; request.height = height;
}

/**
 * Whether cancel() reached this job while the render was in flight.
 *
 * Through a function because `cancel` mutates the job from outside this control flow, which the
 * compiler cannot see: read inline, the state would be narrowed to whatever it was when the job
 * started and the check would be dead code.
 */
const wasCancelled = (job: GeneratorJob): boolean => job.state === 'cancelled';

const clip = (text: string, max = 400): string => (text.length > max ? `${text.slice(0, max)}…` : text);

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** An abort during a render is a cancellation or a timeout, never a mysterious network error. */
function reason(error: unknown, aborted: boolean): string {
  const text = message(error);
  if (aborted && /abort/i.test(text)) return 'This render was stopped — either cancelled, or it ran past the time limit.';
  return text || 'This render failed for a reason the backend did not give.';
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Cancelled.'));
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function extensionFor(contentType: string | null): string {
  const type = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'video/webm') return 'webm';
  if (type === 'video/quicktime') return 'mov';
  if (type === 'video/mp4' || type === 'application/octet-stream') return 'mp4';
  throw new Error('The endpoint returned a non-video response for its saved clip.');
}

/**
 * The credential for a hosted endpoint.
 *
 * A binding stores the *name* of an environment variable, never the key, so that a settings file
 * the renderer can read never contains one. Resolved here, in main, at the moment of the call.
 */
function credential(ref: string): string {
  if (!ref) return '';
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(ref)) throw new Error('The credential must name an environment variable.');
  const key = process.env[ref];
  if (!key) throw new Error(`The credential environment variable ${ref} is not set. Restart Antimatter with it set before rendering.`);
  return key;
}

interface ComfyOutput { filename: string; subfolder: string; type: string }

function videoExtension(filename: string): string | null {
  const match = /\.(mp4|webm|mov)$/i.exec(filename);
  return match?.[1].toLowerCase() ?? null;
}

/** Prefer real video across all output nodes; an earlier preview image is not the render. */
export function firstOutput(outputs: unknown): ComfyOutput | null {
  if (!outputs || typeof outputs !== 'object') return null;
  for (const node of Object.values(outputs as Record<string, unknown>)) {
    if (!node || typeof node !== 'object') continue;
    // Node authors disagree about the key, and all of these carry the same shape.
    for (const key of ['videos', 'gifs', 'images', 'files']) {
      const list = (node as Record<string, unknown>)[key];
      if (!Array.isArray(list)) continue;
      for (const candidate of list) {
        const entry = (candidate && typeof candidate === 'object' ? candidate : {}) as Record<string, unknown>;
        const filename = typeof entry.filename === 'string' ? entry.filename : '';
        if (!filename || !safeFileName(filename) || !videoExtension(filename)) continue;
        return {
          filename,
          subfolder: typeof entry.subfolder === 'string' ? entry.subfolder : '',
          type: typeof entry.type === 'string' ? entry.type : 'output',
        };
      }
    }
  }
  return null;
}

/** The placeholders a workflow may use. */
export const WORKFLOW_PLACEHOLDERS = [
  '%prompt%', '%negative%', '%width%', '%height%', '%frames%', '%fps%', '%seconds%', '%seed%', '%model%',
] as const;

/**
 * Substitute a request into a ComfyUI workflow, structurally.
 *
 * Walking the parsed graph rather than replacing text in the file is the whole trick: a prompt
 * containing a quote or a backslash would otherwise produce a document ComfyUI rejects with a
 * parse error that points at the wrong thing entirely. A placeholder that is the *whole* value
 * takes that value's type, so `"width": "%width%"` becomes a number rather than a numeric string
 * — which matters, because ComfyUI's input validation refuses a string where a node wants an int.
 */
export function substituteWorkflow(graph: unknown, values: Record<string, string | number>): unknown {
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const whole = /^%([a-z]+)%$/.exec(node);
      if (whole && whole[1] in values) return values[whole[1]];
      return node.replace(/%([a-z]+)%/g, (match, name: string) => (name in values ? String(values[name]) : match));
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([key, value]) => [key, walk(value)]));
    }
    return node;
  };
  return walk(graph);
}

/** Read the person's workflow file and fill it in, or say exactly what is wrong with it. */
export function loadWorkflow(path: string, request: GeneratorRequest & { seed: number }, model: string): unknown {
  return prepareWorkflow(path, request, model).graph;
}

/** Track only substitutions the API graph actually passes to node inputs. */
function prepareWorkflow(path: string, request: GeneratorRequest & { seed: number }, model: string): { graph: unknown; inputs: Set<string> } {
  if (!path) throw new Error('This generator has no ComfyUI workflow configured.');
  let text: string;
  try {
    text = readBoundedFile(path, MAX_JSON_BYTES).toString('utf8');
  } catch {
    throw new Error(`The ComfyUI workflow at ${path} could not be read. Export one from ComfyUI in API format and point at it.`);
  }
  let graph: unknown;
  try {
    graph = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON. Use ComfyUI's "Save (API format)", not the plain workflow export.`);
  }
  // The plain export has `nodes`/`links`; the API format is a flat object keyed by node id. They
  // look similar enough that everyone gets this wrong once, so it is named rather than guessed at.
  if (graph && typeof graph === 'object' && Array.isArray((graph as Record<string, unknown>).nodes)) {
    throw new Error(`${path} is a ComfyUI editor workflow, not the API format. Re-export it with "Save (API format)".`);
  }
  if (!graph || typeof graph !== 'object' || Array.isArray(graph) || !Object.keys(graph).length) {
    throw new Error(`${path} does not contain a ComfyUI API workflow.`);
  }
  const inputs = new Set<string>();
  const inspect = (value: unknown): void => {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/%([a-z]+)%/g)) inputs.add(match[1]);
    } else if (Array.isArray(value)) {
      for (const item of value) inspect(item);
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value)) inspect(item);
    }
  };
  for (const value of Object.values(graph)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const node = value as Record<string, unknown>;
    if (typeof node.class_type !== 'string' || !node.class_type.trim() || !node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) continue;
    inspect(node.inputs);
  }
  if (!inputs.has('prompt')) {
    throw new Error('This ComfyUI workflow does not use the Movie prompt. Add %prompt% to a prompt node’s input text, then export it in API format. A title or _meta label does not count.');
  }
  const requestedFrames = Math.max(1, Math.round(request.seconds * request.fps));
  // Wan's temporal VAE requires 4n+1 frames; other configured workflows keep their own shape.
  const frames = request.generatorId === 'wan-2-2-comfy'
    ? Math.max(1, Math.round((requestedFrames - 1) / 4) * 4 + 1) : requestedFrames;
  const substituted = substituteWorkflow(graph, {
    prompt: request.prompt,
    negative: request.negative,
    width: request.width,
    height: request.height,
    frames,
    fps: request.fps,
    seconds: request.seconds,
    seed: request.seed,
    model,
  });
  return { graph: substituted, inputs };
}


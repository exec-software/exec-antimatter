import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import type { ProviderConfig } from '../api/types';
import { defaultImageProfile, validateImageProfile, type ImageGenerationJob, type ImageGenerationRequest,
  type ImageGenerationState } from '../api/imageGeneration';
import { inspectImageDataUrl } from './imageDocuments';
import { writePrivateFileAtomic } from './privateState';

interface Dependencies {
  source(id: string): ProviderConfig | undefined;
  assertDocument(id: string): void;
  attach(id: string, name: string, dataUrl: string): string;
  notify(state: ImageGenerationState): void;
  fetch?: typeof fetch;
  pollMs?: number;
}
const MAX_BYTES = 16 * 1024 * 1024;
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error('Invalid image server response.'); }
  return value as Record<string, unknown>;
};
function restoreJob(value: unknown): ImageGenerationJob {
  const raw = object(value);
  const id = (value: unknown): string => {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value)) { throw new Error('Invalid saved image job id.'); }
    return value;
  };
  const text = (value: unknown, maximum: number): string => {
    if (typeof value !== 'string' || value.length > maximum) { throw new Error('Invalid saved image job text.'); }
    return value;
  };
  if (!['running', 'completed', 'failed', 'cancelled'].includes(String(raw.state))) { throw new Error('Invalid saved image job state.'); }
  if (raw.seed !== undefined && (!Number.isSafeInteger(raw.seed) || (raw.seed as number) < 0 || (raw.seed as number) > 0xffffffff)) {
    throw new Error('Invalid saved image job seed.');
  }
  const interrupted = raw.state === 'running';
  return { id: id(raw.id), documentId: id(raw.documentId), profile: validateImageProfile(raw.profile),
    prompt: text(raw.prompt, 16_000), state: interrupted ? 'failed' : raw.state as ImageGenerationJob['state'],
    phase: interrupted ? 'failed' : text(raw.phase, 80),
    progress: typeof raw.progress === 'number' && Number.isFinite(raw.progress) ? Math.min(100, Math.max(0, raw.progress)) : 0,
    createdAt: text(raw.createdAt, 64),
    ...(raw.seed === undefined ? {} : { seed: raw.seed as number }),
    ...(raw.layerId === undefined ? {} : { layerId: id(raw.layerId) }),
    ...(interrupted ? { error: 'Image generation was interrupted when Antimatter closed.' }
      : raw.error === undefined ? {} : { error: text(raw.error, 400) }),
  };
}
export async function boundedImageResponse(response: Response, maximum = MAX_BYTES): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > maximum) { throw new Error('Image response exceeds the size limit.'); }
  const reader = response.body?.getReader();
  if (!reader) { throw new Error('The image server returned no response body.'); }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) { break; }
      size += next.value.length;
      if (size > maximum) { throw new Error('Image response exceeds the size limit.'); }
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  return Buffer.concat(chunks);
}

/** One active request, with main-only credentials and a snapshot of its connection. */
export class ImageGenerationService {
  private saved: ImageGenerationState = { profile: defaultImageProfile(), jobs: [] };
  private active: { id: string; sourceId: string; endpoint: string; abort: AbortController; done: Promise<void> } | null = null;
  private stopped = false;
  private loadError = '';
  constructor(private readonly path: string, private readonly deps: Dependencies) {
    if (!existsSync(path)) { return; }
    try {
      const stats = lstatSync(path);
      if (!stats.isFile() || stats.isSymbolicLink() || stats.size > 1024 * 1024) { throw new Error('Invalid image generation settings file.'); }
      const value = object(JSON.parse(readFileSync(path, 'utf8')));
      this.saved.profile = validateImageProfile(value.profile);
      if (value.jobs !== undefined && (!Array.isArray(value.jobs) || value.jobs.length > 30)) {
        throw new Error('Invalid saved image job history.');
      }
      // A previous process cannot finish its attachment, but the prompt/model/seed remain useful.
      this.saved.jobs = (value.jobs as unknown[] | undefined ?? []).map(restoreJob);
    } catch (error) { this.loadError = `Image generation settings could not be loaded: ${String(error)}`; }
  }
  state(): ImageGenerationState { return structuredClone(this.saved); }
  busy(): boolean { return this.active !== null; }
  activeSource(): { sourceId: string; endpoint: string } | null {
    return this.active ? { sourceId: this.active.sourceId, endpoint: this.active.endpoint } : null;
  }
  configure(value: unknown): ImageGenerationState {
    if (this.loadError) { throw new Error(this.loadError); }
    const profile = validateImageProfile(value);
    if (profile.sourceId) { this.connection(profile); }
    writePrivateFileAtomic(this.path, JSON.stringify({ profile, jobs: this.saved.jobs }));
    this.saved.profile = profile;
    this.changed();
    return this.state();
  }
  private connection(profile: ImageGenerationState['profile']) {
    const source = this.deps.source(profile.sourceId);
    if (!source) { throw new Error('Choose a saved inference connection for image generation.'); }
    if (profile.adapter === 'beholdd' && source.kind !== 'beholdd') { throw new Error('Choose a Beholdd connection for this model.'); }
    const url = new URL(source.baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('The connection needs a plain HTTP(S) API URL without embedded credentials or query parameters.');
    }
    return { endpoint: url.href.replace(/\/$/, ''), key: source.apiKey ?? '' };
  }
  start(value: ImageGenerationRequest): ImageGenerationState {
    if (this.loadError) { throw new Error(this.loadError); }
    if (this.stopped) { throw new Error('Image generation is shutting down.'); }
    if (this.active) { throw new Error('An image is already generating. Wait or cancel it first.'); }
    if (!value || typeof value.documentId !== 'string' || typeof value.prompt !== 'string'
      || !value.prompt.trim() || value.prompt.length > 16_000) { throw new Error('Choose an image document and enter a prompt of at most 16,000 characters.'); }
    if (value.seed !== undefined && (!Number.isSafeInteger(value.seed) || value.seed < 0 || value.seed > 0xffffffff)) {
      throw new Error('Seed must be a whole number from 0 to 4294967295.');
    }
    this.deps.assertDocument(value.documentId);
    const profile = { ...this.saved.profile };
    if (profile.adapter === 'beholdd' && value.prompt.trim().length > 4000) {
      throw new Error('Beholdd image prompts must contain at most 4,000 characters.');
    }
    const connection = this.connection(profile);
    const job: ImageGenerationJob = { id: `image-${randomUUID()}`, documentId: value.documentId, prompt: value.prompt.trim(),
      profile, seed: value.seed, state: 'running', phase: 'connecting', progress: 0, createdAt: new Date().toISOString() };
    const abort = new AbortController();
    const previousJobs = this.saved.jobs;
    this.saved.jobs = [job, ...this.saved.jobs].slice(0, 30);
    while (Buffer.byteLength(JSON.stringify(this.saved)) > 1024 * 1024 && this.saved.jobs.length > 1) {
      this.saved.jobs.pop();
    }
    try { writePrivateFileAtomic(this.path, JSON.stringify(this.saved)); }
    catch {
      this.saved.jobs = previousJobs;
      throw new Error('Image generation could not be queued because its history could not be saved.');
    }
    const active = { id: job.id, sourceId: profile.sourceId, endpoint: connection.endpoint, abort, done: Promise.resolve() };
    this.active = active;
    active.done = this.run(job, connection, abort.signal).finally(() => {
      if (this.active === active) { this.active = null; }
      this.changed();
    });
    this.changed();
    return this.state();
  }
  cancel(id: string): ImageGenerationState {
    if (this.active?.id === id) { this.active.abort.abort(); }
    return this.state();
  }
  cancelDocument(id: string): void {
    if (this.saved.jobs.find((job) => job.id === this.active?.id)?.documentId === id) { this.active?.abort.abort(); }
  }
  async stopAndDrain(): Promise<void> {
    this.stopped = true;
    this.active?.abort.abort();
    await this.active?.done;
  }
  private changed(): void {
    while (Buffer.byteLength(JSON.stringify(this.saved)) > 1024 * 1024 && this.saved.jobs.length > 1) {
      this.saved.jobs.pop();
    }
    try { writePrivateFileAtomic(this.path, JSON.stringify(this.saved)); }
    catch { console.warn('[image-generation] job history could not be saved.'); }
    try { this.deps.notify(this.state()); }
    catch { console.warn('[image-generation] state notification could not be delivered.'); }
  }
  private async run(job: ImageGenerationJob, connection: { endpoint: string; key: string }, cancelled: AbortSignal): Promise<void> {
    const timed = AbortSignal.timeout(30 * 60 * 1000);
    const signal = AbortSignal.any([cancelled, timed]);
    const request = this.deps.fetch ?? fetch;
    const headers = { 'Content-Type': 'application/json', ...(connection.key ? { Authorization: `Bearer ${connection.key}` } : {}) };
    const withoutCredential = (message: string): string => connection.key ? message.split(connection.key).join('[redacted]') : message;
    let remoteId = '';
    let delivered = false;
    const call = async (suffix: string, init: RequestInit = {}, maximum = 1024 * 1024, requestSignal = signal) => {
      const response = await request(`${connection.endpoint}${suffix}`, { ...init, headers, signal: requestSignal, redirect: 'error' });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Image server returned HTTP ${response.status}.`); }
      const bytes = await boundedImageResponse(response, maximum);
      let decoded: unknown;
      try { decoded = JSON.parse(bytes.toString('utf8')); }
      catch { throw new Error('The image server returned invalid JSON.'); }
      return object(decoded);
    };
    try {
      let dataUrl: string;
      if (job.profile.adapter === 'beholdd') {
        const models = await call('/images/models');
        if (!Array.isArray(models.data) || !models.data.some((entry) => object(entry).id === job.profile.model)) {
          throw new Error('This Beholdd server does not advertise the selected image model. Check the image runtime connection.');
        }
        signal.throwIfAborted();
        // Capture an accepted job's id even if cancellation arrives during the POST response.
        // Otherwise aborting the response can leave an invisible GPU job with no id to cancel.
        const submissionSignal = AbortSignal.any([timed, AbortSignal.timeout(15_000)]);
        let status = await call('/images', { method: 'POST', body: JSON.stringify({ model: job.profile.model,
          prompt: job.prompt, width: job.profile.width, height: job.profile.height, steps: job.profile.steps, seed: job.seed }) },
        1024 * 1024, submissionSignal);
        if (typeof status.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(status.id)) { throw new Error('Image server returned an invalid job id.'); }
        remoteId = status.id;
        for (;;) {
          signal.throwIfAborted();
          job.phase = withoutCredential(typeof status.phase === 'string' ? status.phase : String(status.status)).slice(0, 80);
          job.progress = typeof status.progress === 'number' && Number.isFinite(status.progress)
            ? Math.min(100, Math.max(0, status.progress)) : 0;
          this.changed();
          if (status.status === 'completed') { break; }
          if (status.status === 'failed' || status.status === 'cancelled') { throw new Error(`Image generation ${status.status}. Check the Beholdd image runtime log.`); }
          if (!['queued', 'in_progress'].includes(String(status.status))) { throw new Error('Unexpected image job status.'); }
          await new Promise<void>((resolve, reject) => {
            const stop = () => { clearTimeout(timer); reject(signal.reason); };
            const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, this.deps.pollMs ?? 1000);
            signal.addEventListener('abort', stop, { once: true });
            if (signal.aborted) { stop(); }
          });
          status = await call(`/images/${remoteId}`);
        }
        const response = await request(`${connection.endpoint}/images/${remoteId}/content`, { headers, signal, redirect: 'error' });
        if (!response.ok) { await response.body?.cancel(); throw new Error(`Could not download the image (HTTP ${response.status}).`); }
        dataUrl = `data:image/png;base64,${(await boundedImageResponse(response)).toString('base64')}`;
        const output = status.output && typeof status.output === 'object' ? object(status.output) : {};
        if (typeof output.seed === 'number' && Number.isSafeInteger(output.seed) && output.seed >= 0 && output.seed <= 0xffffffff) {
          job.seed = output.seed;
        }
      } else {
        job.phase = 'generating'; this.changed();
        const response = await call('/images/generations', { method: 'POST', body: JSON.stringify({ model: job.profile.model,
          prompt: job.prompt, n: 1, size: `${job.profile.width}x${job.profile.height}`,
          ...(/^(?:gpt-image|chatgpt-image)/.test(job.profile.model) ? { output_format: 'png' } : { response_format: 'b64_json' }) }) }, 24 * 1024 * 1024);
        const output = Array.isArray(response.data) && response.data.length ? object(response.data[0]) : {};
        if (typeof output.b64_json !== 'string') { throw new Error('This image endpoint must return base64 image data (b64_json).'); }
        dataUrl = `data:image/png;base64,${output.b64_json}`;
      }
      inspectImageDataUrl(dataUrl);
      signal.throwIfAborted();
      job.layerId = this.deps.attach(job.documentId, job.prompt.slice(0, 100), dataUrl);
      job.state = 'completed'; job.phase = 'completed'; job.progress = 100;
      delivered = true;
    } catch (error) {
      job.state = cancelled.aborted ? 'cancelled' : 'failed';
      job.phase = job.state;
      // Server bodies and URLs may contain credentials. Only our messages or a generic network error leave main.
      job.error = cancelled.aborted ? undefined : timed.aborted ? 'Image generation timed out.'
        : error instanceof Error && !/https?:|Bearer|fetch failed/i.test(error.message)
          ? withoutCredential(error.message).slice(0, 400) : 'The image server request failed.';
    } finally {
      if (remoteId && !delivered) {
        try {
          const response = await request(`${connection.endpoint}/images/${remoteId}`, { method: 'DELETE', headers,
            signal: AbortSignal.timeout(5000), redirect: 'error' });
          await response.body?.cancel();
        } catch { /* The job may already have ended; cancellation is scoped to this job only. */ }
      }
    }
  }
}

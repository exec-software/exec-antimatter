import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import type { ProviderConfig } from '../api/types';
import { AUDIO_GENERATION_KINDS, defaultAudioProfiles, validateAudioGenerationRequest, validateAudioProfile,
  type AudioGenerationJob, type AudioGenerationRequest, type AudioGenerationState } from '../api/audioGeneration';
import { AUDIO_ASSET_BYTES } from '../api/audioEditor';
import { inspectAudioDataUrl } from './audioDocuments';
import { writePrivateFileAtomic } from './privateState';

interface Dependencies {
  source(id: string): ProviderConfig | undefined;
  assertDestination(request: AudioGenerationRequest): void;
  attach(request: AudioGenerationRequest, name: string, dataUrl: string): string;
  notify(state: AudioGenerationState): void;
  fetch?: typeof fetch;
  pollMs?: number;
}
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error('Invalid audio server response.'); }
  return value as Record<string, unknown>;
};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value);
const uint32 = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
const PHASES = ['queued', 'loading', 'preparing', 'generating', 'synthesizing', 'decoding', 'exporting', 'completed'];

export async function boundedAudioResponse(response: Response, maximum: number): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > maximum) { await response.body?.cancel(); throw new Error('Audio response exceeds the size limit.'); }
  const reader = response.body?.getReader();
  if (!reader) { throw new Error('The audio server returned an empty response.'); }
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) { break; }
      size += next.value.length;
      if (size > maximum) { throw new Error('Audio response exceeds the size limit.'); }
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  return Buffer.concat(chunks);
}

function restoreJob(value: unknown): AudioGenerationJob {
  const raw = record(value);
  if (!validId(raw.id) || !['running', 'completed', 'failed', 'cancelled'].includes(String(raw.state))
    || typeof raw.createdAt !== 'string' || raw.createdAt.length > 64 || typeof raw.phase !== 'string' || raw.phase.length > 80
    || (raw.error !== undefined && (typeof raw.error !== 'string' || raw.error.length > 400))
    || (raw.clipId !== undefined && !validId(raw.clipId)) || (raw.seed !== undefined && !uint32(raw.seed))
    || (raw.seconds !== undefined && (typeof raw.seconds !== 'number' || !Number.isFinite(raw.seconds) || raw.seconds <= 0 || raw.seconds > 7200))) {
    throw new Error('Invalid saved audio generation job.');
  }
  const interrupted = raw.state === 'running';
  return { id: raw.id, request: validateAudioGenerationRequest(raw.request), profile: validateAudioProfile(raw.profile),
    state: interrupted ? 'failed' : raw.state as AudioGenerationJob['state'], phase: interrupted ? 'failed' : raw.phase,
    progress: typeof raw.progress === 'number' && Number.isFinite(raw.progress) ? Math.max(0, Math.min(100, raw.progress)) : 0,
    createdAt: raw.createdAt,
    ...(interrupted ? { error: 'Audio generation was interrupted when Antimatter closed.' } : raw.error === undefined ? {} : { error: raw.error as string }),
    ...(raw.seed === undefined ? {} : { seed: raw.seed as number }), ...(raw.clipId === undefined ? {} : { clipId: raw.clipId as string }),
    ...(raw.seconds === undefined ? {} : { seconds: raw.seconds as number }),
  };
}

/** Destination and credentials are captured once; completed audio is attached to that session only. */
export class AudioGenerationService {
  private saved: AudioGenerationState = { profiles: defaultAudioProfiles(), jobs: [] };
  private active: { id: string; sourceId: string; endpoint: string; abort: AbortController; done: Promise<void> } | null = null;
  private stopped = false;
  private loadError = false;
  constructor(private readonly path: string, private readonly deps: Dependencies) {
    if (!existsSync(path)) { return; }
    try {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024) { throw new Error('Invalid audio settings file.'); }
      const raw = record(JSON.parse(readFileSync(path, 'utf8')));
      const profiles = record(raw.profiles);
      for (const kind of AUDIO_GENERATION_KINDS) {
        const profile = validateAudioProfile(profiles[kind]);
        if (profile.kind !== kind) { throw new Error('Mismatched audio profile.'); }
        this.saved.profiles[kind] = profile;
      }
      if (raw.jobs !== undefined && (!Array.isArray(raw.jobs) || raw.jobs.length > 30)) { throw new Error('Invalid audio job history.'); }
      this.saved.jobs = ((raw.jobs ?? []) as unknown[]).map(restoreJob);
    } catch { this.loadError = true; }
  }
  state(): AudioGenerationState { return structuredClone(this.saved); }
  busy(): boolean { return this.active !== null; }
  activeSource(): { sourceId: string; endpoint: string } | null {
    return this.active ? { sourceId: this.active.sourceId, endpoint: this.active.endpoint } : null;
  }
  private assertSettings(): void {
    if (this.loadError) { throw new Error('Saved audio generation settings could not be read. Preserve or repair the file before changing it.'); }
  }
  configure(value: unknown): AudioGenerationState {
    this.assertSettings();
    const profile = validateAudioProfile(value);
    if (profile.sourceId) { this.connection(profile.sourceId); }
    const next = { ...this.saved, profiles: { ...this.saved.profiles, [profile.kind]: profile } };
    writePrivateFileAtomic(this.path, JSON.stringify(next));
    this.saved = next;
    this.changed();
    return this.state();
  }
  private connection(id: string): { endpoint: string; key: string } {
    const source = this.deps.source(id);
    if (!source || source.kind !== 'beholdd') { throw new Error('Choose a saved Beholdd audio connection.'); }
    const url = new URL(source.baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('Use an HTTP(S) API URL without embedded credentials or query parameters.');
    }
    return { endpoint: url.href.replace(/\/$/, ''), key: source.apiKey ?? '' };
  }
  start(value: unknown): AudioGenerationState {
    this.assertSettings();
    if (this.stopped) { throw new Error('Audio generation is shutting down.'); }
    if (this.active) { throw new Error('Audio is already generating. Wait or cancel it first.'); }
    const request = validateAudioGenerationRequest(value);
    this.deps.assertDestination(request);
    const profile = { ...this.saved.profiles[request.kind] };
    const connection = this.connection(profile.sourceId);
    const job: AudioGenerationJob = { id: `audio-${randomUUID()}`, request, profile, state: 'running', phase: 'connecting', progress: 0,
      createdAt: new Date().toISOString(), ...(request.seed === undefined ? {} : { seed: request.seed }) };
    const next = { ...this.saved, jobs: [job, ...this.saved.jobs].slice(0, 30) };
    writePrivateFileAtomic(this.path, JSON.stringify(next));
    this.saved = next;
    const active = { id: job.id, sourceId: profile.sourceId, endpoint: connection.endpoint, abort: new AbortController(), done: Promise.resolve() };
    this.active = active;
    active.done = this.run(job, connection, active.abort.signal).finally(() => {
      if (this.active === active) { this.active = null; }
      this.changed();
    });
    this.changed();
    return this.state();
  }
  cancel(id: string): AudioGenerationState {
    if (this.active?.id === id) { this.active.abort.abort(); }
    return this.state();
  }
  cancelDocument(id: string): void {
    if (this.saved.jobs.find((job) => job.id === this.active?.id)?.request.documentId === id) { this.active?.abort.abort(); }
  }
  async stopAndDrain(): Promise<void> { this.stopped = true; this.active?.abort.abort(); await this.active?.done; }
  private changed(): void {
    while (Buffer.byteLength(JSON.stringify(this.saved)) > 1024 * 1024 && this.saved.jobs.length > 1) { this.saved.jobs.pop(); }
    try { writePrivateFileAtomic(this.path, JSON.stringify(this.saved)); } catch { console.warn('[audio-generation] could not save job history.'); }
    try { this.deps.notify(this.state()); } catch { console.warn('[audio-generation] could not deliver a state notification.'); }
  }
  private async run(job: AudioGenerationJob, connection: { endpoint: string; key: string }, cancelled: AbortSignal): Promise<void> {
    const deadline = AbortSignal.timeout(30 * 60 * 1000);
    const signal = AbortSignal.any([cancelled, deadline]);
    const request = this.deps.fetch ?? fetch;
    const headers = { 'Content-Type': 'application/json', ...(connection.key ? { Authorization: `Bearer ${connection.key}` } : {}) };
    let remoteId = '';
    let delivered = false;
    const call = async (suffix: string, init: RequestInit = {}, activeSignal = signal) => {
      const response = await request(`${connection.endpoint}${suffix}`, { ...init, headers, signal: activeSignal, redirect: 'error' });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Audio server returned HTTP ${response.status}.`); }
      const bytes = await boundedAudioResponse(response, 1024 * 1024);
      let parsed: unknown;
      try { parsed = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Audio server returned invalid JSON.'); }
      return record(parsed);
    };
    try {
      const models = await call('/audio/models');
      const advertised = Array.isArray(models.data) ? models.data.find((entry) => entry && typeof entry === 'object'
        && !Array.isArray(entry) && entry.id === job.profile.model) : undefined;
      if (!advertised) {
        throw new Error('This Beholdd server does not advertise the selected audio model.');
      }
      const capability = record(advertised);
      if (!Array.isArray(capability.kinds) || !capability.kinds.includes(job.request.kind)) {
        throw new Error('The selected model does not support this audio capability.');
      }
      signal.throwIfAborted();
      const body = { model: job.profile.model, kind: job.request.kind, prompt: job.request.prompt,
        ...(job.request.kind === 'speech' ? { voice: job.profile.voice } : { seconds: job.profile.seconds, steps: job.profile.steps,
          ...(job.request.seed === undefined ? {} : { seed: job.request.seed }) }),
        ...(job.request.kind !== 'music' ? {} : {
          ...(job.request.bpm === undefined ? {} : { bpm: job.request.bpm }),
          ...(job.request.lyrics === undefined ? {} : { lyrics: job.request.lyrics }),
        }),
      };
      const supportedFields = capability.supported_fields;
      if (!Array.isArray(supportedFields)
        || Object.keys(body).filter((field) => !['model', 'kind', 'prompt'].includes(field))
          .some((field) => !supportedFields.includes(field))) {
        throw new Error('This audio model does not support all of the requested generation settings.');
      }
      if (job.request.kind === 'speech' && (!Array.isArray(capability.voices) || !capability.voices.includes(job.profile.voice))) {
        throw new Error('Choose a voice advertised by the selected speech model.');
      }
      const maximumSeconds = job.request.kind === 'speech' ? 300 : job.profile.seconds;
      if (job.request.start + maximumSeconds > 7200) { throw new Error('The generated audio would extend beyond the session timeline.'); }
      // An accepted job must return its id even if cancellation arrives during submission.
      let status = await call('/audio/generations', { method: 'POST', body: JSON.stringify(body) },
        AbortSignal.any([deadline, AbortSignal.timeout(15_000)]));
      if (!validId(status.id)) { throw new Error('Audio server returned an invalid job id.'); }
      remoteId = status.id;
      for (;;) {
        signal.throwIfAborted();
        job.phase = typeof status.phase === 'string' && PHASES.includes(status.phase) ? status.phase : 'generating';
        job.progress = typeof status.progress === 'number' && Number.isFinite(status.progress) ? Math.max(0, Math.min(100, status.progress)) : 0;
        this.changed();
        if (status.status === 'completed') { break; }
        if (['failed', 'cancelled'].includes(String(status.status))) { throw new Error(`Audio generation ${status.status}. Check the Beholdd audio runtime log.`); }
        if (!['queued', 'in_progress'].includes(String(status.status))) { throw new Error('Unexpected audio generation status.'); }
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) { reject(signal.reason); return; }
          const stop = () => { clearTimeout(timer); reject(signal.reason); };
          const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, this.deps.pollMs ?? 1000);
          signal.addEventListener('abort', stop, { once: true });
        });
        status = await call(`/audio/generations/${remoteId}`);
      }
      const response = await request(`${connection.endpoint}/audio/generations/${remoteId}/content`, { headers, signal, redirect: 'error' });
      if (!response.ok) { await response.body?.cancel(); throw new Error(`Audio download returned HTTP ${response.status}.`); }
      const dataUrl = `data:audio/wav;base64,${(await boundedAudioResponse(response, AUDIO_ASSET_BYTES)).toString('base64')}`;
      const audio = inspectAudioDataUrl(dataUrl);
      const sampleRate = job.request.kind === 'speech' ? 24_000 : 48_000;
      const channels = job.request.kind === 'music' ? 2 : 1;
      if (audio.format !== 'pcm' || audio.bitsPerSample !== 16 || audio.sampleRate !== sampleRate || audio.channels !== channels
        || audio.duration > maximumSeconds + 1 / sampleRate) {
        throw new Error('Generated audio does not match the requested PCM WAV format or duration limit.');
      }
      signal.throwIfAborted();
      this.deps.assertDestination(job.request);
      job.clipId = this.deps.attach(job.request, job.request.prompt.slice(0, 100), dataUrl);
      job.seconds = audio.duration;
      const output = status.output && typeof status.output === 'object' ? record(status.output) : {};
      // Kokoro does not expose seeded sampling; a backend queue seed is not a voice control.
      if (job.request.kind !== 'speech' && uint32(output.seed)) { job.seed = output.seed; }
      job.state = 'completed'; job.phase = 'completed'; job.progress = 100;
      delivered = true;
    } catch (error) {
      job.state = cancelled.aborted ? 'cancelled' : 'failed'; job.phase = job.state;
      const detail = error instanceof Error ? error.message : '';
      job.error = cancelled.aborted ? undefined : deadline.aborted ? 'Audio generation timed out.'
        : detail && !/https?:|Bearer|fetch failed/i.test(detail) && (!connection.key || !detail.includes(connection.key))
          ? detail.slice(0, 400) : 'The audio server request failed.';
    } finally {
      if (remoteId && !delivered) {
        try {
          const response = await request(`${connection.endpoint}/audio/generations/${remoteId}`, { method: 'DELETE', headers,
            signal: AbortSignal.timeout(5000), redirect: 'error' });
          await response.body?.cancel();
        } catch { /* Cancellation remains scoped to the one job this process owns. */ }
      }
    }
  }
}

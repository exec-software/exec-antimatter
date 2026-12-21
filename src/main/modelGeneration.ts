import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  defaultModelProfile, validateModelProfile,
  type ModelGenerationJob, type ModelGenerationProfile, type ModelGenerationRequest, type ModelGenerationState,
} from '../api/modelGeneration';
import type { MeshStats, ModelSource, TextureSlot } from '../api/modelStudio';
import { ensurePrivateDirectory, writePrivateFileAtomic } from './privateState';

/**
 * Running generation jobs, and putting what they produce into the document.
 *
 * The important design decision is that this service never touches the model weights. It owns the
 * queue, the job records, cancellation, and the transaction that attaches a result — and it hands
 * the actual work to a `runner` it is given. The sidecar is a separate process that loads a
 * checkpoint, runs one job and exits, and the reason it is a separate process is that a 4B
 * diffusion model that runs out of VRAM should take a subprocess down with it, not Antimatter.
 *
 * One job at a time, deliberately. Two bakes on one GPU do not finish sooner, they both run out
 * of memory; and someone watching a progress bar for a prop they asked for is better served by a
 * queue they can see than by two jobs thrashing.
 */

const MAX_JOBS = 40;
const HISTORY = 'generation.json';

export interface GeometryResult {
  kind: 'geometry';
  name: string;
  format: 'glb' | 'gltf' | 'obj';
  bytes: Uint8Array;
  stats: MeshStats;
  /** Maps the bake produced alongside the geometry, when it produced any. */
  textures: { slot: TextureSlot; name: string; bytes: Uint8Array; width: number; height: number }[];
}

export interface TextureResult {
  kind: 'texture';
  textures: { slot: TextureSlot; name: string; bytes: Uint8Array; width: number; height: number }[];
}

export type JobResult = GeometryResult | TextureResult;

export interface JobRunner {
  (
    job: ModelGenerationJob,
    concept: Uint8Array | null,
    report: (phase: string, progress: number) => void,
    signal: AbortSignal,
  ): Promise<JobResult>;
}

interface Dependencies {
  /** Where the job history is kept. */
  statePath: string;
  /** Why a job cannot start, from the stack service. Checked at submission, not at queue time. */
  blockedReason(): string | null;
  /** Attach a finished geometry bake, returning the new mesh id. */
  attachMesh(request: { documentId: string; result: GeometryResult; source: ModelSource }): string;
  /** Attach finished maps, returning their new texture ids. Binds them to the mesh's material. */
  attachTextures(request: {
    documentId: string;
    meshId: string | null;
    textures: TextureResult['textures'];
    source: ModelSource;
  }): string[];
  /** Read the concept art a request supplied, as bytes. */
  decodeConcept?(dataUrl: string): Uint8Array;
  runner?: JobRunner;
  notify?(state: ModelGenerationState): void;
}

function decodeDataUrl(dataUrl: string): Uint8Array {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || match[2].length % 4 !== 0) throw new Error('Concept art must be a PNG or JPEG base64 data URL.');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 64 * 1024 * 1024) throw new Error('Concept art exceeds the 64 MiB limit.');
  if (bytes.toString('base64') !== match[2]) throw new Error('The concept art encoding is invalid.');
  return bytes;
}

export class ModelGenerationService {
  private profile: ModelGenerationProfile = defaultModelProfile();
  private jobs: ModelGenerationJob[] = [];
  private controller: AbortController | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: Dependencies) {
    this.restore();
  }

  private restore(): void {
    if (!existsSync(this.deps.statePath)) return;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.deps.statePath, 'utf8'));
      const source = (parsed && typeof parsed === 'object' ? parsed : {}) as { profile?: unknown; jobs?: unknown };
      if (source.profile) this.profile = validateModelProfile(source.profile);
      if (Array.isArray(source.jobs)) {
        // A job that was running when the app closed did not survive the process it ran in, so it
        // is recorded as failed rather than left looking live. Showing a stale spinner on launch
        // is how someone waits an hour for a job that died with the previous session.
        this.jobs = source.jobs.slice(-MAX_JOBS).map((entry) => {
          const job = entry as ModelGenerationJob;
          return job.state === 'running'
            ? { ...job, state: 'failed' as const, error: 'Antimatter closed while this job was running.', finishedAt: new Date().toISOString() }
            : job;
        });
      }
    } catch (error) {
      console.error('[model-studio] unreadable generation history, starting fresh:', error);
      this.jobs = [];
    }
  }

  private persist(): void {
    try {
      ensurePrivateDirectory(dirname(this.deps.statePath));
      writePrivateFileAtomic(this.deps.statePath, `${JSON.stringify({ version: 1, profile: this.profile, jobs: this.jobs.slice(-MAX_JOBS) }, null, 2)}\n`);
    } catch (error) {
      // History is a convenience. Losing it must not fail a job that has already run.
      console.warn('[model-studio] generation history could not be saved:', error);
    }
  }

  private publish(): void {
    this.persist();
    try { this.deps.notify?.(this.state()); }
    catch (error) { console.error('[model-studio] generation listener failed:', error); }
  }

  private update(id: string, patch: Partial<ModelGenerationJob>): void {
    this.jobs = this.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job));
    this.publish();
  }

  state(): ModelGenerationState {
    return { profile: this.profile, jobs: [...this.jobs], blocked: this.blocked() };
  }

  private blocked(): string | null {
    if (!this.deps.runner) {
      return 'Generation is not wired up in this build. The studio, its documents and the stack setup are real; the sidecar that runs the models is not connected yet.';
    }
    return this.deps.blockedReason();
  }

  configure(profile: unknown): ModelGenerationState {
    this.profile = validateModelProfile(profile);
    this.publish();
    return this.state();
  }

  busy(): boolean { return this.jobs.some((job) => job.state === 'running'); }

  start(request: ModelGenerationRequest): ModelGenerationState {
    const blocked = this.blocked();
    if (blocked) throw new Error(blocked);
    if (this.busy()) throw new Error('A generation job is already running. Wait for it or cancel it first.');
    if (!request || (request.kind !== 'geometry' && request.kind !== 'texture')) {
      throw new Error('A generation request is either a geometry or a texture job.');
    }
    const prompt = typeof request.prompt === 'string' ? request.prompt.trim() : '';
    if (!prompt || prompt.length > 8000) throw new Error('Describe what to make, in up to 8,000 characters.');
    if (request.seed !== undefined && (!Number.isInteger(request.seed) || request.seed < 0 || request.seed > 0xffffffff)) {
      throw new Error('A seed must be a uint32.');
    }
    const concept = request.conceptDataUrl
      ? (this.deps.decodeConcept ?? decodeDataUrl)(request.conceptDataUrl)
      : null;

    const job: ModelGenerationJob = {
      id: `job-${randomUUID()}`,
      kind: request.kind,
      documentId: request.documentId,
      meshId: request.kind === 'texture' ? request.meshId : null,
      prompt,
      profile: this.profile,
      seed: request.seed ?? null,
      state: 'running',
      phase: 'queued',
      progress: 0,
      error: null,
      producedMeshId: null,
      producedTextureIds: [],
      createdAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.jobs = [...this.jobs, job].slice(-MAX_JOBS);
    this.publish();
    this.queue = this.queue.then(() => this.run(job, concept)).catch((error) => {
      console.error('[model-studio] job queue fault:', error);
    });
    return this.state();
  }

  private async run(job: ModelGenerationJob, concept: Uint8Array | null): Promise<void> {
    const current = this.jobs.find((entry) => entry.id === job.id);
    if (!current || current.state !== 'running') return;
    const controller = new AbortController();
    this.controller = controller;
    const source: ModelSource = {
      kind: 'generated',
      prompt: job.prompt,
      conceptAssetId: null,
      generator: job.kind === 'geometry' ? 'trellis2' : 'hunyuan3d-paint',
      jobId: job.id,
      createdAt: new Date().toISOString(),
    };
    try {
      const result = await this.deps.runner!(
        job,
        concept,
        (phase, progress) => this.update(job.id, {
          phase: phase.slice(0, 120),
          progress: Math.max(0, Math.min(1, progress)),
        }),
        controller.signal,
      );
      if (controller.signal.aborted) throw new Error('cancelled');
      // Attaching is one transaction per kind, and it happens after the runner is finished: a
      // document edit mid-bake would be a revision the panel has to reconcile against a job that
      // may still fail.
      if (result.kind === 'geometry') {
        const meshId = this.deps.attachMesh({ documentId: job.documentId, result, source });
        const textureIds = result.textures.length
          ? this.deps.attachTextures({ documentId: job.documentId, meshId, textures: result.textures, source })
          : [];
        this.update(job.id, {
          state: 'completed', phase: 'done', progress: 1,
          producedMeshId: meshId, producedTextureIds: textureIds, finishedAt: new Date().toISOString(),
        });
      } else {
        const textureIds = this.deps.attachTextures({
          documentId: job.documentId, meshId: job.meshId, textures: result.textures, source,
        });
        this.update(job.id, {
          state: 'completed', phase: 'done', progress: 1,
          producedTextureIds: textureIds, finishedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      const cancelled = controller.signal.aborted || (error instanceof Error && error.message === 'cancelled');
      this.update(job.id, {
        state: cancelled ? 'cancelled' : 'failed',
        phase: cancelled ? 'cancelled' : 'failed',
        error: cancelled ? null : (error instanceof Error ? error.message : 'The generation job failed.'),
        finishedAt: new Date().toISOString(),
      });
    } finally {
      this.controller = null;
    }
  }

  cancel(id: string): ModelGenerationState {
    const job = this.jobs.find((entry) => entry.id === id);
    if (!job) throw new Error('No such generation job.');
    if (job.state === 'running') this.controller?.abort();
    return this.state();
  }

  /** Cancel anything belonging to a document that is being deleted. */
  cancelDocument(documentId: string): void {
    if (this.jobs.some((job) => job.state === 'running' && job.documentId === documentId)) this.controller?.abort();
  }

  async stopAndDrain(): Promise<void> {
    this.controller?.abort();
    await this.queue.catch(() => {});
  }
}

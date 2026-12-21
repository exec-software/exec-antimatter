/**
 * Running the stages and launches a Nib workspace declares.
 *
 * One at a time, always started by a person, always cancellable. The first is a practical limit —
 * these builds compete for every core on the machine and several of them write the same output
 * trees, so two at once is slower than one and sometimes corrupt. The second is policy: Atoma can
 * read everything here and start nothing, so a conversation cannot spend forty minutes of someone
 * else's machine. The tool surface simply does not offer a start.
 *
 * The spawner is injected. Build steps here are real scripts that compile an engine, and a test
 * that genuinely ran one would take longer than the rest of the suite put together; with it
 * injected, the sequencing, cancellation, output handling and diagnostic parsing — which is where
 * the bugs actually are — are all exercised.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import {
  OUTPUT_LIMIT, RECENT_LIMIT, findStage, findTarget, stageOrder,
  type DiagnosticPattern, type EngineWorkspace, type PipelineRun, type PipelineState, type RunDiagnostic,
} from '../api/engineWorkspace';
import { resolveLaunchCommand, resolveStageCommand } from './engineWorkspace';

/** A line longer than this is a minified blob or a progress bar, not a diagnostic. */
const MAX_LINE = 2000;
/** Belt and braces against a pathological declared pattern on a very long build. */
const MAX_DIAGNOSTICS = 500;

export interface SpawnRequest {
  executable: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

/** Resolves with the exit code; rejects only when the process could not be started. */
export type Spawner = (
  request: SpawnRequest,
  output: (text: string) => void,
  signal: AbortSignal,
) => Promise<number>;

/** The real one: argv, no shell, output decoded incrementally so a long build streams. */
export const spawnProcess: Spawner = (request, output, signal) => new Promise((done, fail) => {
  const child = spawn(request.executable, request.args, {
    cwd: request.cwd,
    env: { ...process.env, ...request.env },
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
  let settled = false;
  const finish = (fn: () => void) => { if (!settled) { settled = true; fn(); } };

  child.stdout?.on('data', (chunk: Buffer) => output(decoders.stdout.write(chunk)));
  child.stderr?.on('data', (chunk: Buffer) => output(decoders.stderr.write(chunk)));
  child.on('error', (error) => finish(() => fail(error)));
  child.on('close', (code, killedBy) => {
    output(decoders.stdout.end() + decoders.stderr.end());
    // A killed process has a null code; report it as a failure rather than as a silent success.
    finish(() => done(code ?? (killedBy ? 143 : 1)));
  });

  const stop = () => {
    // SIGTERM first: these scripts spawn compilers and engines that clean up after themselves.
    child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 5000).unref?.();
  };
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});

/** Split streamed text into whole lines, keeping the remainder for the next chunk. */
class LineBuffer {
  private pending = '';

  push(text: string, emit: (line: string) => void): void {
    this.pending += text;
    let index = this.pending.indexOf('\n');
    while (index >= 0) {
      emit(this.pending.slice(0, index).replace(/\r$/, ''));
      this.pending = this.pending.slice(index + 1);
      index = this.pending.indexOf('\n');
      // A single line without newlines must not grow without bound.
      if (this.pending.length > MAX_LINE * 8) { emit(this.pending.slice(0, MAX_LINE)); this.pending = ''; }
    }
  }

  flush(emit: (line: string) => void): void {
    if (this.pending) { emit(this.pending); this.pending = ''; }
  }
}

/**
 * Match one output line against the workspace's declared patterns.
 *
 * Exported because it is worth testing directly: it is the part of this file that turns a wall of
 * build output into something clickable, and a capture-group index that is off by one produces a
 * diagnostic pointing at the wrong file rather than an error.
 */
export function matchDiagnostics(line: string, patterns: DiagnosticPattern[]): RunDiagnostic[] {
  if (line.length > MAX_LINE) return [];
  const found: RunDiagnostic[] = [];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    try {
      match = new RegExp(pattern.pattern).exec(line);
    } catch {
      continue;
    }
    if (!match) continue;
    const group = (index: number): string | null => (index > 0 ? match![index] ?? null : null);
    const number = (index: number): number | null => {
      const text = group(index);
      if (text === null) return null;
      const parsed = Number.parseInt(text, 10);
      return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
    };
    const captured = group(pattern.file);
    found.push({
      severity: pattern.severity,
      // Joined with a forward slash rather than `path.join`: this is a workspace-relative path
      // for display and for the open handler to resolve, not a path on this machine yet.
      file: captured !== null && pattern.base ? `${pattern.base}/${captured}` : captured,
      line: number(pattern.line),
      column: number(pattern.column),
      message: (group(pattern.message) ?? line).slice(0, 1000),
      raw: line.slice(0, MAX_LINE),
    });
    // One line is one diagnostic; a second pattern matching the same line is the same problem.
    break;
  }
  return found;
}

export interface PipelineDependencies {
  workspace: () => EngineWorkspace | null;
  spawner?: Spawner;
  notify?: (state: PipelineState) => void;
}

export interface StartStageRequest {
  targetId: string;
  stageId: string;
  /** Run the stages this one requires first, in order. */
  includePrerequisites?: boolean;
  /** Declared option name to value, validated against the stage's own range. */
  options?: Record<string, number>;
}

export interface StartLaunchRequest {
  targetId: string;
  launchId: string;
  /** Appended to the declared argv; only accepted when the launch says it takes them. */
  arguments?: string[];
}

export class EnginePipelineService {
  private runs: PipelineRun[] = [];

  private activeId: string | null = null;

  private controller: AbortController | null = null;

  constructor(private readonly deps: PipelineDependencies) {}

  state(): PipelineState {
    const active = this.activeId ? this.runs.find((run) => run.id === this.activeId) ?? null : null;
    return {
      active,
      recent: this.runs.filter((run) => run.id !== this.activeId).slice(0, RECENT_LIMIT),
      blocked: this.blocked(),
    };
  }

  busy(): boolean {
    return this.activeId !== null;
  }

  /** Why a start would be refused right now, in words the panel can show as-is. */
  blocked(): string | null {
    if (!this.deps.workspace()) return 'No Nib workspace is open. Open a checkout whose root holds nib.workspace.nildata.';
    const active = this.activeId ? this.runs.find((run) => run.id === this.activeId) : null;
    if (active) return `${active.label} is still running. One at a time: these builds share the machine's cores and output trees.`;
    return null;
  }

  private emit(): void {
    this.deps.notify?.(this.state());
  }

  private record(run: PipelineRun): void {
    this.runs = [run, ...this.runs].slice(0, RECENT_LIMIT + 1);
  }

  /**
   * Build one stage, optionally after everything it requires.
   *
   * Prerequisites run as separate entries rather than as one opaque job, because "the engine
   * build failed" and "the Matrix build failed" need different responses, and a single combined
   * log makes you find out which by reading it.
   */
  async startStage(request: StartStageRequest): Promise<PipelineRun[]> {
    const workspace = this.deps.workspace();
    if (!workspace) throw new Error('No Nib workspace is open.');
    const target = findTarget(workspace, request.targetId);
    if (!target) throw new Error(`This workspace declares no target "${request.targetId}".`);
    const stage = findStage(workspace, target, request.stageId);
    if (!stage) throw new Error(`Target "${target.id}" declares no stage "${request.stageId}".`);

    const blocked = this.blocked();
    if (blocked) throw new Error(blocked);

    const planned = request.includePrerequisites
      ? stageOrder(workspace, target, stage.id)
      : [stage];

    const completed: PipelineRun[] = [];
    for (const step of planned) {
      const resolved = resolveStageCommand(workspace, target, step.id);
      if ('error' in resolved) throw new Error(resolved.error);

      // Options are declared with a range; anything outside it is refused rather than clamped,
      // because silently building with JOBS=16 when you asked for 64 is a confusing machine.
      const env: Record<string, string> = {};
      for (const option of step.options) {
        const value = request.options?.[option.name] ?? option.value;
        if (!Number.isSafeInteger(value) || value < option.minimum || value > option.maximum) {
          throw new Error(`${option.name} must be a whole number from ${option.minimum} to ${option.maximum}.`);
        }
        env[option.name] = String(value);
      }

      const run = await this.execute({
        targetId: target.id,
        what: step.id,
        label: `${target.name} · ${step.label}`,
        request: { ...resolved, env },
        patterns: workspace.diagnostics,
      });
      completed.push(run);
      // A failed prerequisite stops the chain: the next stage would compile against stale output.
      if (run.phase !== 'done') break;
    }
    return completed;
  }

  /** Start a declared launch — the editor, a client, a server, a smoke test. */
  async startLaunch(request: StartLaunchRequest): Promise<PipelineRun> {
    const workspace = this.deps.workspace();
    if (!workspace) throw new Error('No Nib workspace is open.');
    const target = findTarget(workspace, request.targetId);
    if (!target) throw new Error(`This workspace declares no target "${request.targetId}".`);
    const launch = target.launches.find((entry) => entry.id === request.launchId);
    if (!launch) throw new Error(`Target "${target.id}" declares no launch "${request.launchId}".`);

    const blocked = this.blocked();
    if (blocked) throw new Error(blocked);

    const extra = (request.arguments ?? []).filter((value) => value.length > 0);
    if (extra.length > 32) throw new Error('A launch takes up to 32 extra arguments.');
    for (const value of extra) {
      if (value.length > 1024 || value.includes('\0')) throw new Error('A launch argument is not valid.');
    }
    const resolved = resolveLaunchCommand(workspace, target, launch.id, extra);
    if ('error' in resolved) throw new Error(resolved.error);

    return this.execute({
      targetId: target.id,
      what: `launch:${launch.id}`,
      label: `${target.name} · ${launch.label}`,
      request: { ...resolved, env: {} },
      patterns: workspace.diagnostics,
    });
  }

  private async execute(input: {
    targetId: string;
    what: string;
    label: string;
    request: SpawnRequest;
    patterns: DiagnosticPattern[];
  }): Promise<PipelineRun> {
    const run: PipelineRun = {
      id: `run-${randomUUID()}`,
      targetId: input.targetId,
      what: input.what,
      label: input.label,
      phase: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null,
      output: [],
      outputTruncated: false,
      diagnostics: [],
      error: null,
    };
    this.record(run);
    this.activeId = run.id;
    this.controller = new AbortController();
    this.emit();

    const lines = new LineBuffer();
    const take = (line: string): void => {
      run.output.push(line.slice(0, MAX_LINE));
      if (run.output.length > OUTPUT_LIMIT) {
        run.output.splice(0, run.output.length - OUTPUT_LIMIT);
        run.outputTruncated = true;
      }
      if (run.diagnostics.length < MAX_DIAGNOSTICS) {
        run.diagnostics.push(...matchDiagnostics(line, input.patterns));
      }
    };

    // Batched: a verbose build emits thousands of lines, and one IPC message each would flood
    // the renderer with more work than the build itself.
    let dirty = false;
    const ticker = setInterval(() => { if (dirty) { dirty = false; this.emit(); } }, 250);
    ticker.unref?.();

    try {
      const spawner = this.deps.spawner ?? spawnProcess;
      const code = await spawner(input.request, (text) => {
        lines.push(text, take);
        dirty = true;
      }, this.controller.signal);
      lines.flush(take);
      run.exitCode = code;
      if (this.controller.signal.aborted) {
        run.phase = 'cancelled';
      } else if (code === 0) {
        run.phase = 'done';
      } else {
        run.phase = 'failed';
        const named = run.diagnostics.filter((entry) => entry.severity === 'error').length;
        run.error = named > 0
          ? `Exited with code ${code}; ${named} error${named === 1 ? '' : 's'} found in the output.`
          : `Exited with code ${code}.`;
      }
    } catch (error) {
      lines.flush(take);
      run.phase = this.controller.signal.aborted ? 'cancelled' : 'failed';
      run.error = error instanceof Error ? error.message : 'The process could not be started.';
    } finally {
      clearInterval(ticker);
      run.finishedAt = new Date().toISOString();
      this.activeId = null;
      this.controller = null;
      this.emit();
    }
    return run;
  }

  /** Stop what is running. A cancelled build has left a partial output tree behind. */
  cancel(): boolean {
    if (!this.controller) return false;
    this.controller.abort();
    return true;
  }

  /** On quit: stop the child and let the run settle, so nothing is left orphaned. */
  async stopAndDrain(timeoutMs = 8000): Promise<void> {
    if (!this.controller) return;
    this.controller.abort();
    const deadline = Date.now() + timeoutMs;
    while (this.activeId !== null && Date.now() < deadline) {
      await new Promise((done) => { setTimeout(done, 50); });
    }
  }

  /** One run's full output, which the state deliberately does not carry twice. */
  run(id: string): PipelineRun | null {
    return this.runs.find((entry) => entry.id === id) ?? null;
  }
}

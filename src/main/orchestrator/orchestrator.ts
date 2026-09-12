import { backoffMs, CONTINUATION_DELAY_MS, validateForDispatch, type ServiceConfig } from './config';
import type { Tracker } from './tracker';
import { ensureWorkspace, removeWorkspace, runHook, runHookOrThrow } from './workspace';
import {
  emptyState,
  normalizeState,
  OrchestratorError,
  type Issue,
  type OrchestratorState,
  type RunAttempt,
  type Workspace,
} from './types';

/**
 * The Symphony scheduler (spec §7–8).
 *
 * This is the only component that mutates scheduling state: every worker outcome comes back
 * here and becomes an explicit transition. It deliberately imports nothing from Electron or
 * from Antimatter's provider layer — the agent arrives as a callback — so the loop can be
 * reasoned about, and tested, on its own.
 */

export interface AgentJob {
  issue: Issue;
  workspace: Workspace;
  /** null on the first attempt; >= 1 on a retry or continuation (§12.3). */
  attempt: number | null;
  config: ServiceConfig;
  promptTemplate: string;
  /** Resolves when the orchestrator wants the run abandoned (terminal state, stall, shutdown). */
  signal: AbortSignal;
  /**
   * Reports that the run is alive. Stall detection measures time since the last event, so a
   * runner that does not call this will be killed at the stall timeout for working quietly.
   */
  touch(event?: string): void;
}

export interface LogEvent {
  level: 'info' | 'warn' | 'error';
  message: string;
  issueId?: string;
  issueIdentifier?: string;
  sessionId?: string;
  [key: string]: unknown;
}

export interface WorkflowSnapshot {
  config: ServiceConfig;
  promptTemplate: string;
  /** Reasons dispatch cannot run this tick; empty means go (§6.3). */
  problems: string[];
}

export interface OrchestratorDeps {
  /** Re-read on every tick so a fixed WORKFLOW.md recovers without a restart (§6.2). */
  loadWorkflow(): WorkflowSnapshot;
  createTracker(config: ServiceConfig): Tracker;
  /** Runs one agent session. Resolving means the turn loop ended cleanly. */
  runAgent(job: AgentJob): Promise<void>;
  /**
   * Where this issue's agent works. Defaults to a directory of its own under workspace.root
   * (§9.2); a source of work that already owns a checkout — Snitch points an issue at the repo
   * the bug is in — returns that instead. Cleanup still only ever touches workspace.root, so a
   * borrowed directory is never removed.
   */
  resolveWorkspace?(issue: Issue, config: ServiceConfig): Workspace;
  log(event: LogEvent): void;
  now?(): number;
}

interface Worker {
  controller: AbortController;
  startedAt: number;
}

export class Orchestrator {
  private state: OrchestratorState;
  private readonly workers = new Map<string, Worker>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private ticking = false;

  constructor(private readonly deps: OrchestratorDeps) {
    const snapshot = this.safeWorkflow();
    this.state = emptyState(
      snapshot?.config.pollIntervalMs ?? 30_000,
      snapshot?.config.agent.maxConcurrentAgents ?? 10
    );
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private safeWorkflow(): WorkflowSnapshot | null {
    try {
      return this.deps.loadWorkflow();
    } catch (error) {
      // §6.2 — an invalid reload must not crash the service; keep the last good config.
      this.deps.log({ level: 'error', message: `workflow reload failed: ${(error as Error).message}` });
      return null;
    }
  }

  /** §8.1 — validate, clean up stale terminal workspaces, then tick immediately and on cadence. */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    const snapshot = this.safeWorkflow();
    if (snapshot) await this.cleanupTerminalWorkspaces(snapshot);

    await this.tick();
    this.schedule();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.tickTimer) clearTimeout(this.tickTimer);
    this.tickTimer = null;

    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();

    for (const [issueId, worker] of this.workers) {
      worker.controller.abort();
      this.workers.delete(issueId);
    }
  }

  private schedule(): void {
    if (!this.running) return;
    if (this.tickTimer) clearTimeout(this.tickTimer);
    this.tickTimer = setTimeout(() => void this.tick().finally(() => this.schedule()), this.state.pollIntervalMs);
  }

  /** §8.1 — one poll tick. Reconciliation always runs, even when dispatch is blocked. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;

    try {
      const snapshot = this.safeWorkflow();
      if (!snapshot) return;

      this.state.pollIntervalMs = snapshot.config.pollIntervalMs;
      this.state.maxConcurrentAgents = snapshot.config.agent.maxConcurrentAgents;

      await this.reconcile(snapshot);

      const problems = snapshot.problems.length ? snapshot.problems : validateForDispatch(snapshot.config);
      if (problems.length) {
        this.deps.log({ level: 'error', message: `dispatch skipped: ${problems.join('; ')}` });
        return;
      }

      await this.dispatchCycle(snapshot);
    } finally {
      this.ticking = false;
    }
  }

  /** §8.2 — eligibility. Every clause here is a reason not to start duplicate work. */
  private eligible(issue: Issue, config: ServiceConfig): boolean {
    const active = new Set(config.tracker.activeStates.map(normalizeState));
    const terminal = new Set(config.tracker.terminalStates.map(normalizeState));
    const state = normalizeState(issue.state);

    if (!active.has(state) || terminal.has(state)) return false;
    if (this.state.running.has(issue.id) || this.state.claimed.has(issue.id)) return false;

    // A Todo with a live blocker would generate code against work that does not exist yet.
    if (state === 'todo' && issue.blockedBy.some((blocker) => !blocker.state || !terminal.has(normalizeState(blocker.state)))) {
      return false;
    }
    return true;
  }

  /** §8.2 — priority ascending with unknown last, then oldest, then identifier. */
  private static sortCandidates(issues: Issue[]): Issue[] {
    return [...issues].sort((a, b) => {
      const left = a.priority ?? Number.POSITIVE_INFINITY;
      const right = b.priority ?? Number.POSITIVE_INFINITY;
      if (left !== right) return left - right;

      const created = (a.createdAt ?? Number.POSITIVE_INFINITY) - (b.createdAt ?? Number.POSITIVE_INFINITY);
      if (created !== 0) return created;

      return a.identifier.localeCompare(b.identifier);
    });
  }

  /** §8.3 — per-state caps fall back to the global limit. */
  private stateSlots(state: string, config: ServiceConfig): number {
    const limit = config.agent.maxConcurrentAgentsByState[normalizeState(state)];
    const cap = limit ?? config.agent.maxConcurrentAgents;
    let used = 0;
    for (const entry of this.state.running.values()) {
      if (normalizeState(entry.issue.state) === normalizeState(state)) used += 1;
    }
    return Math.max(cap - used, 0);
  }

  private async dispatchCycle(snapshot: WorkflowSnapshot): Promise<void> {
    const { config } = snapshot;
    let tracker: Tracker;
    try {
      tracker = this.deps.createTracker(config);
    } catch (error) {
      this.deps.log({ level: 'error', message: `tracker unavailable: ${(error as Error).message}` });
      return;
    }

    let candidates: Issue[];
    try {
      candidates = await tracker.fetchCandidateIssues();
    } catch (error) {
      // §11.4 — a candidate fetch failure skips this tick; running work is untouched.
      this.deps.log({ level: 'error', message: `candidate fetch failed: ${(error as Error).message}` });
      return;
    }

    for (const issue of Orchestrator.sortCandidates(candidates)) {
      const globalSlots = Math.max(this.state.maxConcurrentAgents - this.state.running.size, 0);
      if (globalSlots <= 0) break;
      if (!this.eligible(issue, config)) continue;
      if (this.stateSlots(issue.state, config) <= 0) continue;

      this.launch(issue, snapshot, null);
    }
  }

  /** Claims the issue and runs one attempt. Never awaited by the tick, so a slow agent cannot stall polling. */
  private launch(issue: Issue, snapshot: WorkflowSnapshot, attempt: number | null): void {
    const { config } = snapshot;
    this.state.claimed.add(issue.id);

    const controller = new AbortController();
    const startedAt = this.now();
    const run: RunAttempt = {
      issueId: issue.id,
      issueIdentifier: issue.identifier,
      attempt,
      workspacePath: '',
      startedAt,
      phase: 'PreparingWorkspace',
    };

    this.workers.set(issue.id, { controller, startedAt });
    this.state.running.set(issue.id, { issue, attempt: run, session: null, startedAt });
    this.deps.log({
      level: 'info',
      message: `dispatch started attempt=${attempt ?? 0}`,
      issueId: issue.id,
      issueIdentifier: issue.identifier,
    });

    void this.execute(issue, snapshot, attempt, run, controller)
      .then(() => this.finish(issue, config, null))
      .catch((error: Error) => this.finish(issue, config, error));
  }

  private async execute(
    issue: Issue,
    snapshot: WorkflowSnapshot,
    attempt: number | null,
    run: RunAttempt,
    controller: AbortController
  ): Promise<void> {
    const { config } = snapshot;

    const workspace = this.deps.resolveWorkspace
      ? this.deps.resolveWorkspace(issue, config)
      : ensureWorkspace(config.workspaceRoot, issue.identifier);
    run.workspacePath = workspace.path;

    if (workspace.createdNow) {
      await runHookOrThrow('afterCreate', config.hooks.afterCreate, workspace.path, config.hooks.timeoutMs);
    }
    await runHookOrThrow('beforeRun', config.hooks.beforeRun, workspace.path, config.hooks.timeoutMs);

    run.phase = 'StreamingTurn';
    try {
      await this.deps.runAgent({
        issue,
        workspace,
        attempt,
        config,
        promptTemplate: snapshot.promptTemplate,
        signal: controller.signal,
        touch: (event) => this.touch(issue.id, event),
      });
      run.phase = 'Succeeded';
    } finally {
      // §9.4 — after_run runs on every outcome once the workspace exists, and its failure is
      // logged rather than raised: it must never turn a completed run into a failed one.
      const after = await runHook(config.hooks.afterRun, workspace.path, config.hooks.timeoutMs);
      if (after.ran && (after.timedOut || after.code !== 0)) {
        this.deps.log({
          level: 'warn',
          message: `after_run hook ${after.timedOut ? 'timed out' : `exited ${after.code}`}`,
          issueId: issue.id,
          issueIdentifier: issue.identifier,
        });
      }
    }
  }

  /** §7.3 — worker exit. Clean exits schedule a short continuation; failures back off. */
  private finish(issue: Issue, config: ServiceConfig, error: Error | null): void {
    const entry = this.state.running.get(issue.id);
    if (entry) {
      this.state.totals.secondsRunning += Math.max(0, (this.now() - entry.startedAt) / 1000);
    }
    this.state.running.delete(issue.id);
    this.workers.delete(issue.id);

    if (error) {
      const code = error instanceof OrchestratorError ? error.code : 'turn_failed';
      const attempt = (this.state.retryAttempts.get(issue.id)?.attempt ?? 0) + 1;
      this.deps.log({
        level: 'error',
        message: `attempt failed (${code}): ${error.message}`,
        issueId: issue.id,
        issueIdentifier: issue.identifier,
      });
      this.queueRetry(issue, attempt, backoffMs(attempt, config.agent.maxRetryBackoffMs), error.message);
      return;
    }

    this.state.completed.add(issue.id);
    this.deps.log({ level: 'info', message: 'attempt completed', issueId: issue.id, issueIdentifier: issue.identifier });
    // §7.1 — a clean exit is not "done forever": re-check shortly in case the issue is still active.
    this.queueRetry(issue, 1, CONTINUATION_DELAY_MS, null);
  }

  /** §8.4 — one timer per issue; a new retry always replaces the old one. */
  private queueRetry(issue: Issue, attempt: number, delayMs: number, error: string | null): void {
    const existing = this.timers.get(issue.id);
    if (existing) clearTimeout(existing);

    this.state.claimed.add(issue.id);
    this.state.retryAttempts.set(issue.id, {
      issueId: issue.id,
      identifier: issue.identifier,
      attempt,
      dueAt: this.now() + delayMs,
      error,
    });

    this.timers.set(
      issue.id,
      setTimeout(() => void this.fireRetry(issue.id, attempt), delayMs)
    );
  }

  /** §8.4 — on fire, re-fetch candidates; the issue may have moved on while we waited. */
  private async fireRetry(issueId: string, attempt: number): Promise<void> {
    this.timers.delete(issueId);
    this.state.retryAttempts.delete(issueId);
    // Stopped, or only ever ticked once: release the claim rather than leaving the issue
    // looking permanently in flight, so a later start() can pick it up again.
    if (!this.running) return this.release(issueId);

    const snapshot = this.safeWorkflow();
    if (!snapshot) return this.release(issueId);

    let candidates: Issue[];
    try {
      candidates = await this.deps.createTracker(snapshot.config).fetchCandidateIssues();
    } catch (error) {
      this.deps.log({ level: 'warn', message: `retry fetch failed: ${(error as Error).message}`, issueId });
      return this.release(issueId);
    }

    const issue = candidates.find((candidate) => candidate.id === issueId);
    if (!issue) return this.release(issueId);

    this.state.claimed.delete(issueId);
    if (!this.eligible(issue, snapshot.config)) return this.release(issueId);

    if (this.state.running.size >= this.state.maxConcurrentAgents) {
      this.queueRetry(issue, attempt, backoffMs(attempt, snapshot.config.agent.maxRetryBackoffMs), 'no available orchestrator slots');
      return;
    }
    this.launch(issue, snapshot, attempt);
  }

  private release(issueId: string): void {
    this.state.claimed.delete(issueId);
    this.state.retryAttempts.delete(issueId);
  }

  /**
   * §8.5 liveness. The orchestrator stays the only thing that mutates its own state, so a
   * runner reports progress here rather than writing the session itself. Without this,
   * reconcile() measures from startedAt and aborts a healthy turn on a slow local model the
   * moment it passes the stall timeout.
   */
  private touch(issueId: string, event?: string): void {
    const entry = this.state.running.get(issueId);
    if (!entry) return;

    const at = this.now();
    entry.session = entry.session
      ? { ...entry.session, lastEvent: event ?? entry.session.lastEvent, lastEventAt: at }
      : {
          sessionId: `${entry.issue.identifier}-${entry.attempt.attempt ?? 0}`,
          threadId: entry.issue.id,
          turnId: String(entry.attempt.attempt ?? 0),
          lastEvent: event ?? null,
          lastEventAt: at,
          lastMessage: null,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          reportedInputTokens: 0,
          reportedOutputTokens: 0,
          reportedTotalTokens: 0,
          turnCount: 1,
        };
  }

  /** §8.5 — stall detection, then a tracker state refresh for everything still running. */
  private async reconcile(snapshot: WorkflowSnapshot): Promise<void> {
    const { config } = snapshot;

    if (config.runner.stallTimeoutMs > 0) {
      for (const [issueId, entry] of [...this.state.running]) {
        const last = entry.session?.lastEventAt ?? entry.startedAt;
        if (this.now() - last <= config.runner.stallTimeoutMs) continue;

        this.deps.log({ level: 'warn', message: 'stalled; terminating', issueId, issueIdentifier: entry.issue.identifier });
        this.workers.get(issueId)?.controller.abort();
      }
    }

    const ids = [...this.state.running.keys()];
    if (!ids.length) return;

    let states: Map<string, string>;
    try {
      states = await this.deps.createTracker(config).fetchIssueStatesByIds(ids);
    } catch (error) {
      // §8.5 — keep workers running and try again next tick.
      this.deps.log({ level: 'warn', message: `state refresh failed: ${(error as Error).message}` });
      return;
    }

    const active = new Set(config.tracker.activeStates.map(normalizeState));
    const terminal = new Set(config.tracker.terminalStates.map(normalizeState));

    for (const [issueId, entry] of [...this.state.running]) {
      const current = states.get(issueId);
      if (!current) continue;
      const state = normalizeState(current);

      if (terminal.has(state)) {
        this.workers.get(issueId)?.controller.abort();
        await removeWorkspace(config.workspaceRoot, entry.issue.identifier, config.hooks).catch(() => false);
        this.deps.log({ level: 'info', message: `terminal (${current}); stopped`, issueId, issueIdentifier: entry.issue.identifier });
      } else if (active.has(state)) {
        entry.issue = { ...entry.issue, state: current };
      } else {
        // Neither active nor terminal: stop, but leave the workspace alone.
        this.workers.get(issueId)?.controller.abort();
        this.deps.log({ level: 'info', message: `no longer active (${current}); stopped`, issueId });
      }
    }
  }

  /** §8.6 — drop workspaces for issues that finished while we were not running. */
  private async cleanupTerminalWorkspaces(snapshot: WorkflowSnapshot): Promise<void> {
    const { config } = snapshot;
    try {
      const finished = await this.deps.createTracker(config).fetchIssuesByStates(config.tracker.terminalStates);
      for (const issue of finished) {
        await removeWorkspace(config.workspaceRoot, issue.identifier, config.hooks).catch(() => false);
      }
    } catch (error) {
      // A cleanup failure is a warning, never a reason to refuse to start.
      this.deps.log({ level: 'warn', message: `startup cleanup skipped: ${(error as Error).message}` });
    }
  }

  /** §13.3 — the runtime snapshot a dashboard or IPC handler reads. */
  snapshot() {
    const activeSeconds = [...this.state.running.values()].reduce(
      (total, entry) => total + Math.max(0, (this.now() - entry.startedAt) / 1000),
      0
    );

    return {
      running: [...this.state.running.values()].map((entry) => ({
        issueId: entry.issue.id,
        identifier: entry.issue.identifier,
        title: entry.issue.title,
        state: entry.issue.state,
        phase: entry.attempt.phase,
        attempt: entry.attempt.attempt,
        startedAt: entry.startedAt,
        turnCount: entry.session?.turnCount ?? 0,
        sessionId: entry.session?.sessionId ?? null,
      })),
      retrying: [...this.state.retryAttempts.values()],
      totals: { ...this.state.totals, secondsRunning: this.state.totals.secondsRunning + activeSeconds },
      rateLimits: this.state.rateLimits,
      pollIntervalMs: this.state.pollIntervalMs,
      maxConcurrentAgents: this.state.maxConcurrentAgents,
    };
  }
}

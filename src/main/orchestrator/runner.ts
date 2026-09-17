import type { AccessMode } from '../../api/types';
import type { Message } from '../../api/types';
import { fitToBudget } from '../context';
import * as mcp from '../mcp';
import { withSituation } from '../prompt';
import { runToolLoop, type StreamingProvider, type ToolActivity, type ToolRuntime } from '../toolLoop';
import { allowedUnattended } from '../toolPolicy';
import type { ServiceConfig } from './config';
import type { AgentJob, LogEvent } from './orchestrator';
import { FALLBACK_PROMPT, renderPrompt } from './workflow';
import { assertRunnableIn } from './workspace';
import { OrchestratorError, type Issue } from './types';

/**
 * The agent runner (spec §10, §12), implemented against Antimatter itself.
 *
 * The specification launches a separate coding-agent app-server over stdio. Antimatter *is* the
 * coding agent, so a turn is a run of our own tool loop instead of a subprocess: same prompt
 * assembly, same continuation semantics, same per-issue workspace, no protocol in between.
 *
 * Approval policy (§10.5 requires one to be documented, and forbids hanging):
 *
 *   default                    read and write tools run; anything that executes commands or
 *                              posts outward is refused, and the model is told why.
 *   approval_policy: never     everything the tool policy allows runs unattended.
 *
 * Nobody is watching an orchestrated run, so it never waits on a human — it answers its own
 * approvals and records each decision.
 */

export interface ProviderChoice {
  provider: StreamingProvider;
  providerId: string;
  model: string;
  /** From the model's profile, so an unattended run is bounded by the model, not by a constant. */
  maxOutputTokens: number;
  /** Prompt-side budget after reserving output and tool headroom. */
  budgetTokens: number;
}

export interface RunnerDeps {
  /** Picks the provider and model for a run, honouring any pin in the workflow. */
  resolveProvider(config: ServiceConfig): ProviderChoice;
  /** Test seam for the MCP runtime; production uses the globally leased runtime. */
  toolRuntime?: ToolRuntime;
  onActivity(activity: ToolActivity): void;
  onContent(runId: string, chunk: string): void;
  log(event: LogEvent): void;
  /** A turn is about to stream. Lets a multi-stage pipeline mark the work as actually started. */
  onTurnStart?(issue: Issue, attempt: number | null): void;
  /**
   * How the turn ended, before the orchestrator sees it. The pipeline that dispatched the issue
   * reads the transcript here — a QA verdict is in the text, not in the exit status — and
   * decides what the next stage is. Errors are reported and then rethrown unchanged, so the
   * orchestrator's own retry and backoff are untouched.
   */
  onTurnEnd?(issue: Issue, result: { ok: boolean; content: string; error?: string }): void;
}

/** §12.2 — the template sees a plain object, with keys the prompt can reach by dot path. */
const templateView = (issue: Issue): Record<string, unknown> => ({
  id: issue.id,
  identifier: issue.identifier,
  title: issue.title,
  description: issue.description ?? '',
  priority: issue.priority,
  state: issue.state,
  branchName: issue.branchName ?? '',
  url: issue.url ?? '',
  labels: issue.labels,
  blockedBy: issue.blockedBy.map((blocker) => ({ ...blocker })),
});

/**
 * §7.1 — the first turn carries the whole task. Continuation turns must not resend it: the
 * thread already holds it, and repeating it invites the model to start over.
 */
const continuationGuidance = (issue: Issue, turn: number): string =>
  `Continue working ${issue.identifier}. This is turn ${turn} in the same session; the task and everything ` +
  `you have already done are above. Check what is actually finished before doing more, then either ` +
  `carry on or state plainly that it is done or blocked.`;

export function createRunner(deps: RunnerDeps): (job: AgentJob) => Promise<void> {
  return async function runAgent(job: AgentJob): Promise<void> {
    const { issue, workspace, config, attempt } = job;

    // §9.5 invariant 1 — refuse to work anywhere but this issue's own workspace.
    assertRunnableIn(workspace, workspace.path);
    const choice = deps.resolveProvider(config);
    const mode: AccessMode = config.runner.approvalPolicy === 'never' ? 'full' : 'ask';
    const threadId = `${issue.id}-${attempt ?? 0}-${Date.now().toString(36)}`;
    const ownedRuntime = deps.toolRuntime ? null : await mcp.createWorkspaceRuntime(workspace.path, job.signal);
    const runtime = deps.toolRuntime ?? ownedRuntime!;

    try {
      const system = withSituation(null, {
        workspace: workspace.path,
        workspaceConfirmed: true,
        mode,
        tools: runtime
        .enabledTools()
        .filter((entry) => allowedUnattended(entry.tool.name))
        .map((entry) => entry.tool.name),
        maxOutputTokens: choice.maxOutputTokens,
      });
      let transcript: Message[] | null = null;

      for (let turn = 1; turn <= config.agent.maxTurns; turn += 1) {
      const turnId = `${threadId}-turn-${turn}`;
      const sessionId = `${threadId}-${turn}`;
      const prompt =
        turn > 1
          ? continuationGuidance(issue, turn)
          : job.promptTemplate.trim()
            ? renderPrompt(job.promptTemplate, templateView(issue), attempt)
            : `${FALLBACK_PROMPT}\n\n${issue.identifier}: ${issue.title}\n\n${issue.description ?? ''}`;
      const messages: Message[] = transcript
        ? [...transcript, { id: `${turnId}-user`, role: 'user', content: prompt }]
        : [
            { id: `${threadId}-system`, role: 'system', content: system },
            { id: `${turnId}-user`, role: 'user', content: prompt },
          ];

      job.touch('turn_started', turn);
      deps.onTurnStart?.(issue, attempt);
      deps.log({
        level: 'info',
        message: `turn started turn=${turn} model=${choice.model} mode=${mode} workspace=${workspace.path}`,
        issueId: issue.id,
        issueIdentifier: issue.identifier,
        sessionId,
      });

      const turnController = new AbortController();
      let timedOut = false;
      const cancel = () => turnController.abort();
      if (job.signal.aborted) cancel();
      else job.signal.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => {
        timedOut = true;
        turnController.abort();
      }, config.runner.turnTimeoutMs);

      let result;
      try {
        result = await runToolLoop({
          provider: choice.provider,
          request: {
            messages,
            model: choice.model,
            providerId: choice.providerId,
            requestId: turnId,
            responseMessageId: `${turnId}-assistant`,
            maxTokens: choice.maxOutputTokens,
            accessMode: mode,
            useTools: true,
          },
          runId: turnId,
          mode,
          signal: turnController.signal,
          workspace: workspace.path,
          workspaceConfirmed: true,
          requireToolCall: true,
          fit: (conversation) => fitToBudget(conversation, choice.budgetTokens).messages,
          toolFilter: allowedUnattended,
          toolRuntime: runtime,
          // Every chunk and every tool transition is a sign of life; reconcile() reads these.
          onContent: (chunk) => {
            job.touch('content', turn);
            deps.onContent(turnId, chunk);
          },
          onAlive: () => job.touch('alive', turn),
          onActivity: (activity) => {
            job.touch(activity.status, turn);
            deps.onActivity(activity);
          },
          // Unattended: answer from policy rather than waiting for a person (§10.5). A command that
          // reaches past the workspace is only asked about because it is the user's call, and no
          // user is here to make it.
          requestApproval: async (activity) => {
            const approved = !activity.caution && (mode === 'full' || activity.tier !== 'danger');
            deps.log({
              level: approved ? 'info' : 'warn',
              message:
                `${approved ? 'approval_auto_approved' : 'approval_refused'} ${activity.toolName} (${activity.tier})` +
                (activity.caution ? `: ${activity.caution}` : ''),
              issueId: issue.id,
              issueIdentifier: issue.identifier,
              sessionId,
            });
            return approved;
          },
        });
      } catch (error) {
        const failure = timedOut
          ? new OrchestratorError('turn_timeout', `${issue.identifier}: turn ${turn} timed out after ${config.runner.turnTimeoutMs} ms.`)
          : job.signal.aborted
            ? new OrchestratorError('turn_cancelled', `${issue.identifier}: the orchestrator cancelled turn ${turn}.`)
            : (error as Error);
        if (!job.signal.aborted) deps.onTurnEnd?.(issue, { ok: false, content: '', error: failure.message });
        throw failure;
      } finally {
        clearTimeout(timer);
        job.signal.removeEventListener('abort', cancel);
      }

      deps.log({
        level: 'info',
        message: `turn ended turn=${turn} rounds=${result.rounds} toolCalls=${result.toolCalls} chars=${result.content.length}`,
        issueId: issue.id,
        issueIdentifier: issue.identifier,
        sessionId,
      });

      const failure =
        result.reason === 'stalled'
          ? new OrchestratorError('turn_failed', `${issue.identifier}: the agent repeated the same tool call without progress.`)
          : result.reason === 'truncated'
            ? new OrchestratorError('turn_failed', `${issue.identifier}: the model reached its output limit before answering.`)
          : result.stoppedAtLimit
            ? new OrchestratorError('turn_timeout', `${issue.identifier}: the tool loop reached its round ceiling.`)
            : null;

      deps.onTurnEnd?.(issue, { ok: !failure, content: result.content, ...(failure ? { error: failure.message } : {}) });
      if (failure) throw failure;

      transcript = result.transcript;
      // The tracker is authoritative after every normal turn, including the last allowed one.
      // A terminal transition there is what marks this workspace for cleanup before the worker
      // exits; short-circuiting on maxTurns used to strand it until the next app restart.
      const shouldContinue = await job.shouldContinue();
        if (turn >= config.agent.maxTurns || !shouldContinue) return;
      }
    } finally {
      await ownedRuntime?.shutdown();
    }
  };
}

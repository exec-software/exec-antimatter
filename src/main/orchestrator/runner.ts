import type { AccessMode } from '../../api/types';
import { runToolLoop, type StreamingProvider, type ToolActivity } from '../toolLoop';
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
}

export interface RunnerDeps {
  /** Picks the provider and model for a run, honouring any pin in the workflow. */
  resolveProvider(config: ServiceConfig): ProviderChoice;
  /**
   * Points the tool servers at this workspace. It is global today, which is why
   * agent.max_concurrent_agents is pinned to 1 in WORKFLOW.md.
   */
  useWorkspace(path: string): Promise<void>;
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
  blockedBy: issue.blockedBy.map((blocker) => blocker.identifier ?? blocker.id ?? 'unknown'),
});

/**
 * §7.1 — the first turn carries the whole task. Continuation turns must not resend it: the
 * thread already holds it, and repeating it invites the model to start over.
 */
const continuationGuidance = (issue: Issue, attempt: number): string =>
  `Continue working ${issue.identifier}. This is continuation ${attempt}; the task and everything ` +
  `you have already done are above. Check what is actually finished before doing more, then either ` +
  `carry on or state plainly that it is done or blocked.`;

export function createRunner(deps: RunnerDeps): (job: AgentJob) => Promise<void> {
  return async function runAgent(job: AgentJob): Promise<void> {
    const { issue, workspace, config, attempt } = job;

    // §9.5 invariant 1 — refuse to work anywhere but this issue's own workspace.
    assertRunnableIn(workspace, workspace.path);
    await deps.useWorkspace(workspace.path);

    const choice = deps.resolveProvider(config);
    const sessionId = `${issue.identifier}-${attempt ?? 0}`;
    const isContinuation = attempt !== null && attempt >= 1;

    let prompt: string;
    if (isContinuation) {
      prompt = continuationGuidance(issue, attempt);
    } else if (job.promptTemplate.trim()) {
      // §5.5 — a template error fails this attempt only; the orchestrator decides about retrying.
      prompt = renderPrompt(job.promptTemplate, templateView(issue), attempt);
    } else {
      prompt = `${FALLBACK_PROMPT}\n\n${issue.identifier}: ${issue.title}\n\n${issue.description ?? ''}`;
    }

    const mode: AccessMode = config.runner.approvalPolicy === 'never' ? 'full' : 'ask';
    deps.log({
      level: 'info',
      message: `turn started model=${choice.model} mode=${mode} workspace=${workspace.path}`,
      issueId: issue.id,
      issueIdentifier: issue.identifier,
      sessionId,
    });

    deps.onTurnStart?.(issue, attempt);

    const result = await runToolLoop({
      provider: choice.provider,
      request: {
        messages: [{ id: sessionId, role: 'user', content: prompt }],
        model: choice.model,
        providerId: choice.providerId,
        requestId: sessionId,
        maxTokens: choice.maxOutputTokens,
        accessMode: mode,
        useTools: true,
      },
      runId: sessionId,
      mode,
      maxRounds: config.agent.maxTurns,
      signal: job.signal,
      // Every chunk and every tool transition is a sign of life; reconcile() reads these.
      onContent: (chunk) => {
        job.touch('content');
        deps.onContent(sessionId, chunk);
      },
      // A server keepalive counts as life. Without this, a turn spending five minutes building
      // one tool call looks identical to a hung one and reconciliation aborts it (§8.5).
      onAlive: () => job.touch('alive'),
      onActivity: (activity) => {
        job.touch(activity.status);
        deps.onActivity(activity);
      },
      // Unattended: answer from policy rather than waiting for a person (§10.5).
      requestApproval: async (activity) => {
        const approved = mode === 'full' || activity.tier !== 'danger';
        deps.log({
          level: approved ? 'info' : 'warn',
          message: `${approved ? 'approval_auto_approved' : 'approval_refused'} ${activity.toolName} (${activity.tier})`,
          issueId: issue.id,
          issueIdentifier: issue.identifier,
          sessionId,
        });
        return approved;
      },
    }).catch((error: Error) => {
      // The orchestrator decides about retrying; whoever dispatched the issue still needs to
      // hear that this attempt ended badly, so report before rethrowing unchanged.
      deps.onTurnEnd?.(issue, { ok: false, content: '', error: error.message });
      throw error;
    });

    deps.log({
      level: 'info',
      message: `turn ended rounds=${result.rounds} toolCalls=${result.toolCalls} chars=${result.content.length}`,
      issueId: issue.id,
      issueIdentifier: issue.identifier,
      sessionId,
    });

    // The failure that matters most is a model that explains what it would do and does nothing.
    // Recording that as a completed run would cache the non-result forever.
    const refused =
      result.toolCalls === 0 && !isContinuation
        ? new OrchestratorError(
            'turn_failed',
            `${issue.identifier}: the agent called no tools, so nothing was read or written.`
          )
        : result.stoppedAtLimit
          ? new OrchestratorError(
              'turn_timeout',
              `${issue.identifier}: stopped after ${config.agent.maxTurns} rounds without finishing.`
            )
          : null;

    deps.onTurnEnd?.(issue, { ok: !refused, content: result.content, ...(refused ? { error: refused.message } : {}) });
    if (refused) throw refused;
  };
}

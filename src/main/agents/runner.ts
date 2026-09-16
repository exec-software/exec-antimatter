import { randomUUID } from 'node:crypto';
import type { AccessMode } from '../../api/types';
import * as carbon from '../carbon';
import * as mcp from '../mcp';
import { fitToBudget } from '../context';
import { withSituation } from '../prompt';
import { runToolLoop, type StreamingProvider, type ToolActivity } from '../toolLoop';
import { allowedUnattended } from '../toolPolicy';
import * as profiles from './profiles';
import * as registry from './registry';
import * as tasks from './tasks';
import type { AgentDefinition, Task } from './types';

/**
 * Dispatching an agent.
 *
 * A run is one pass of the same tool loop the chat window uses, with three things swapped: the
 * agent's standing brief goes in front of the task, its allowlist narrows the toolset, and the
 * transcript is written to a carbon instead of a window. That last part is what makes a session
 * openable afterwards — there is no separate log format to invent, and a run that finished
 * yesterday reads exactly like a chat.
 *
 * Queue tasks run one at a time, while every run owns an isolated workspace-bound tool runtime.
 * That keeps a background task independent from interactive chat and orchestrator workers.
 */

export interface ProviderChoice {
  provider: StreamingProvider;
  providerId: string;
  model: string;
  maxOutputTokens: number;
  /** What is left of the window for the prompt, so a long run can be trimmed back into it. */
  budgetTokens: number;
  sourceName: string;
}

/**
 * How a run ended, for whoever was waiting on it.
 *
 * The queue already records the shape of a run — rounds, tool calls, whether it failed. A
 * conversation that handed over its turn needs the other half: what the agent actually wrote.
 */
export interface TaskResult {
  agentName: string;
  /** Everything the agent wrote. Empty when it failed before writing anything. */
  content: string;
  /** Why it stopped, when that was not simply finishing. */
  ending: string | null;
  /** Rounds and tool calls, in the same words the queue uses. Null when it never started. */
  summary: string | null;
}

export interface RunnerDeps {
  /** Resolves the agent's preferred source and model, falling back to whatever chat would use. */
  resolveProvider(providerName: string | null, model: string | null): ProviderChoice | null;
  /** The workspace to use when neither the task nor the agent names one. */
  defaultWorkspace(): string;
  /** Whether that inherited workspace is one a person actually nominated. */
  defaultWorkspaceConfirmed(): boolean;
  onActivity(activity: ToolActivity): void;
  /** Streamed text, so a session can be watched live rather than only read afterwards. */
  onContent(taskId: string, chunk: string): void;
  /** Something in the queue changed: a claim, a result, a new due time. */
  onChange(): void;
  /**
   * A run is over, however it ended. Called for every terminal outcome, including the ones that
   * never reach the model: a turn that is waiting on this task has to hear "no agent by that
   * name" as reliably as it hears an answer, or it waits for one that is never coming.
   */
  onResult(task: Task, result: TaskResult): void;
}

let deps: RunnerDeps | null = null;
let pumping = false;
let shuttingDown = false;
const cancels = new Map<string, AbortController>();

export function configure(next: RunnerDeps): void {
  deps = next;
  shuttingDown = false;
  tasks.onChange(() => next.onChange());
}

/** True while a task is being worked, which is what the Agents view counts. */
export const busy = (): boolean => pumping;

export function stop(taskId: string): void {
  cancels.get(taskId)?.abort();
  tasks.cancel(taskId);
}

/** Abort live work and make it resumable on the next launch instead of stranding `running`. */
export function shutdown(): void {
  shuttingDown = true;
  for (const controller of cancels.values()) controller.abort();
  cancels.clear();
  tasks.requeueRunning();
}

/** The brief the model actually receives: who it is, then what it was asked for. */
function compose(agent: AgentDefinition, task: Task, workspace: string): string {
  return [
    agent.prompt.trim(),
    '',
    `You are working in ${workspace}.`,
    '',
    // An agent that does not know its budget cannot spend it. Left unsaid, a model with fourteen
    // rounds available stops after seven and offers to continue if asked — but nobody is there to
    // ask, so the offer is where the work ends.
    `This run gives you ${agent.maxRounds} rounds of tool calls. Reaching the last one ends the ` +
      `run wherever it stands, so finish inside them. There is no reason to stop short of them ` +
      `either: nobody is waiting between rounds, and no one is there to ask you to continue.`,
    '',
    `## Task: ${task.title}`,
    '',
    task.prompt.trim(),
  ].join('\n');
}

async function runOne(task: Task): Promise<void> {
  if (!deps) throw new Error('the agent runner has no dependencies yet');

  const agent = registry.find(task.agentId);
  if (!agent) {
    const missing = `no agent named ${task.agentId} is installed`;
    tasks.settle(task.id, { ok: false, error: missing });
    deps.onResult(task, { agentName: task.agentId, content: '', ending: missing, summary: null });
    return;
  }

  // Under an orchestration profile the model comes from the agent's role, so a coder writes the
  // patch and a generalist does the rest inside one run. An agent that pins its own model keeps
  // it: naming a model in the agent's file is a more specific statement than naming a role, and
  // the more specific one should win.
  const profile = agent.model ? null : profiles.selected();
  const binding = profile ? profiles.bindingFor(agent, profile) : null;
  const choice = deps.resolveProvider(binding?.provider ?? agent.provider, binding?.model ?? agent.model);
  if (!choice) {
    const disconnected = 'no inference source is connected';
    tasks.settle(task.id, { ok: false, error: disconnected });
    deps.onResult(task, { agentName: agent.name, content: '', ending: disconnected, summary: null });
    return;
  }

  // A task that names its directory was aimed there deliberately, which is what the write guard
  // wants to know. One that falls back to the shell's directory inherits its standing too — an
  // agent must not be the way a turn gets to write somewhere nobody chose.
  const workspace = task.workspace || deps.defaultWorkspace();
  const chosen = !!task.workspace || deps.defaultWorkspaceConfirmed();
  const mode: AccessMode = agent.access;

  // A carbon per run, keyed by its own id: two runs of a scheduled task are two sessions.
  const sessionId = randomUUID();
  const record = carbon.ensure({
    threadId: sessionId,
    model: choice.model,
    sourceName: choice.sourceName,
    workspace,
    accessMode: mode,
  });
  // A routed run is part of the conversation that gave it away, so its record goes into that
  // conversation's carbon as well as its own. Exporting the chat then gives the whole exchange —
  // the ask, the handoff, every tool call, the answer — instead of stopping at "Handed to".
  const replyCarbon = task.reply?.threadId ?? null;
  const keep = (entry: carbon.CarbonEntry): void => {
    carbon.add(sessionId, entry);
    if (replyCarbon) carbon.add(replyCarbon, { ...entry, label: `${agent.name} · ${entry.label ?? entry.kind}` });
  };
  const note = (text: string): void => keep({ kind: 'note', label: 'note', body: text });
  note(`${agent.name} — ${task.title} (${task.source}); model ${choice.model} on ${choice.sourceName}; carbon ${record.id}`);

  const controller = new AbortController();
  cancels.set(task.id, controller);
  const allowed = new Set(agent.tools);
  const toolFilter = allowed.size ? (name: string) => allowed.has(name) : allowedUnattended;
  let runtime: mcp.WorkspaceRuntime | null = null;

  try {
    runtime = await mcp.createWorkspaceRuntime(workspace, controller.signal);
    const offeredToolNames = runtime
      .enabledTools()
      .map((entry) => entry.tool.name)
      .filter(toolFilter);
    const prompt = compose(agent, task, workspace);
    // The same grounding interactive chat gets: an unattended agent that decides it cannot run
    // commands fails the task and leaves a transcript that reads like a refusal.
    const system = withSituation(null, {
      workspace,
      workspaceConfirmed: chosen,
      mode,
      tools: offeredToolNames,
    });

    keep({ kind: 'system', body: system });
    keep({ kind: 'user', body: prompt });
    tasks.update(task.id, { carbonId: record.id });

    const result = await runToolLoop({
      provider: choice.provider,
      request: {
        messages: [
          { id: 'system', role: 'system', content: system },
          { id: sessionId, role: 'user', content: prompt },
        ],
        model: choice.model,
        providerId: choice.providerId,
        requestId: sessionId,
        threadId: sessionId,
        maxTokens: choice.maxOutputTokens,
        accessMode: mode,
        useTools: true,
      },
      runId: task.id,
      mode,
      maxRounds: agent.maxRounds,
      signal: controller.signal,
      workspaceConfirmed: chosen,
      workspace,
      // Agents run many rounds by design; their own tool results would otherwise overflow.
      fit: (conversation) => fitToBudget(conversation, choice.budgetTokens).messages,
      toolFilter,
      toolRuntime: runtime,
      requireToolCall: true,
      // Nobody can say "continue" to a background run, so one that is stopped still reports.
      reportWhenStopped: true,
      onContent: (chunk) => deps!.onContent(task.id, chunk),
      onActivity: (activity) => {
        if (activity.status === 'done' || activity.status === 'failed' || activity.status === 'denied') {
          keep({
            kind: 'tool',
            label: activity.toolName,
            body: `args: ${activity.args}\n\n${activity.result ?? ''}`,
          });
        }
        deps!.onActivity(activity);
      },
      // Nobody is here to answer, so an 'ask' decision is a refusal with a reason the model can
      // read and work around. An agent that needs to write says so in its own access mode.
      requestApproval: async (activity) => {
        note(`${activity.toolName} needed approval; nobody was watching, so it was refused.`);
        return false;
      },
    });

    // Why it ended matters to whoever reads the task later: out of rounds is not the same
    // failure as going round in circles, and neither is the same as finishing.
    const ending =
      result.reason === 'finished'
        ? null
        : result.reason === 'stalled'
          ? 'it kept repeating the same tool call'
          : result.reason === 'truncated'
            ? 'it reached its output limit before writing an answer'
            : `it reached its ${agent.maxRounds}-round ceiling with work still to do`;

    keep({ kind: 'assistant', body: result.content });
    note(`${result.rounds} round(s), ${result.toolCalls} tool call(s)${ending ? `; ended because ${ending}` : ''}.`);
    const summary = `${result.rounds} round(s), ${result.toolCalls} tool call(s)`;
    tasks.settle(task.id, {
      ok: result.reason === 'finished',
      carbonId: record.id,
      summary,
      error: ending ?? undefined,
    });
    deps!.onResult(task, { agentName: agent.name, content: result.content, ending, summary });
  } catch (error) {
    const message = (error as Error).message || String(error);
    note(`failed: ${message}`);
    tasks.settle(task.id, { ok: false, carbonId: record.id, error: message });
    deps!.onResult(task, { agentName: agent.name, content: '', ending: message, summary: null });
  } finally {
    await runtime?.shutdown();
    cancels.delete(task.id);
  }
}

/**
 * Works the queue until nothing is ready. Safe to call from anywhere, as often as you like:
 * a second caller returns immediately rather than starting a second worker.
 */
export async function pump(): Promise<void> {
  if (pumping || !deps || shuttingDown) return;
  pumping = true;
  deps.onChange();

  try {
    for (;;) {
      if (shuttingDown) break;
      const task = tasks.claim();
      if (!task) break;
      try {
        await runOne(task);
      } catch (error) {
        // A failure inside settle or carbon must not strand the queue.
        console.error('[agents] run collapsed:', error);
        tasks.settle(task.id, { ok: false, error: (error as Error).message });
      }
    }
  } finally {
    pumping = false;
    deps.onChange();
  }
}

/** Checks for work that has come due. Called on a timer, so schedules fire without a nudge. */
export const tick = (): void => {
  void pump();
};

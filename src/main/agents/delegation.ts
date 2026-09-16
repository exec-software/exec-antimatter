import type { AccessMode } from '../../api/types';
import type { McpTool, ToolCallResult } from '../mcp';
import type { ToolActivity, ToolCallOptions, ToolRuntime } from '../toolLoop';
import * as registry from './registry';
import { catalogue } from './router';
import * as runner from './runner';
import * as tasks from './tasks';
import type { AgentDefinition } from './types';

/**
 * Agents as a tool of the conversation's own model.
 *
 * The chat model keeps the conversation. When part of the work belongs to a specialist it calls
 * run_agent: the agent works alone, with its own tools, in the same workspace, and its report
 * comes back as the call's result. The model that was asked is the one that answers, with the
 * subagent's findings in front of it. Routing a whole turn away before the chat model saw it did
 * the opposite, and left the conversation holding a note and somebody else's transcript.
 *
 * The tool is served here rather than by an MCP server because it needs the app's own queue,
 * runner and approval prompt — and because an agent must never be offered it. A subagent that can
 * start subagents has no bottom.
 */

export const SERVER_ID = 'antimatter.agents';
export const SERVER_NAME = 'Agents';
export const TOOL_NAME = 'run_agent';

/** Which run a run_agent call became, so the conversation can list it and open it. */
export interface SubagentRef {
  taskId: string;
  agentId: string;
  agentName: string;
  title: string;
}

export interface DelegationContext {
  /** The assistant message this turn is writing. Its subagents are filed under it. */
  messageId: string;
  threadId: string;
  workspace: string;
  workspaceConfirmed: boolean;
  /** The conversation's permissions. An agent never runs with more than these. */
  mode: AccessMode;
  /** The conversation's approval prompt, so a subagent's question reaches the person watching. */
  requestApproval(activity: ToolActivity, signal?: AbortSignal): Promise<boolean>;
  /** A tool event for the conversation's transcript. */
  report(activity: ToolActivity): void;
}

const RANK: Record<AccessMode, number> = { read: 0, ask: 1, full: 2 };

/** The lesser of two permissions. */
export const narrower = (a: AccessMode, b: AccessMode): AccessMode => (RANK[a] <= RANK[b] ? a : b);

export function toolDefinition(agents: AgentDefinition[]): McpTool {
  return {
    name: TOOL_NAME,
    description: [
      'Hand a self-contained piece of work to one of the specialist agents below, and wait for its report.',
      'The agent works in this workspace with only its own tools. It sees nothing of this conversation',
      'except the task you write, and it cannot ask you anything, so put everything it needs in the task.',
      'Several run_agent calls in one reply run at the same time. The report comes back as the result of',
      'this call, and you still answer the user yourself: read it, check what matters, and say what it found.',
      '',
      'Use an agent for a job its description names, or to do independent pieces at once. Do small steps',
      'yourself; a handoff costs a whole agent run.',
      '',
      'Agents:',
      catalogue(agents),
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', enum: agents.map((agent) => agent.id), description: 'The agent, by id.' },
        task: {
          type: 'string',
          description:
            'The whole brief: what to do, where, what you already know, and what to report back. The agent reads nothing else.',
        },
        title: { type: 'string', description: 'A label of six words or fewer, shown to the user while it works.' },
      },
      required: ['agent', 'task'],
    },
    enabled: true,
  };
}

/** The first clause of the brief, when the model did not name the task. */
function label(brief: string): string {
  const first = brief.split(/[.\n!?]/)[0]?.trim() ?? '';
  return first.length > 58 ? `${first.slice(0, 55).trimEnd()}…` : first || 'Untitled task';
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

async function run(
  args: Record<string, unknown>,
  options: ToolCallOptions | undefined,
  context: DelegationContext
): Promise<ToolCallResult> {
  const id = text(args.agent);
  const agent = id ? registry.find(id) : null;
  if (!agent) {
    const installed = registry.list().map((entry) => entry.id).join(', ') || 'none';
    return { ok: false, text: `There is no agent named "${id}". Installed agents: ${installed}.`, attempted: false };
  }
  const brief = text(args.task);
  if (!brief) {
    return { ok: false, text: 'run_agent needs a task. The agent sees nothing but what you write there.', attempted: false };
  }

  const task = tasks.add({
    agentId: agent.id,
    title: text(args.title) || label(brief),
    prompt: brief,
    source: 'chat',
    workspace: context.workspace,
    parent: { threadId: context.threadId, messageId: context.messageId },
    startNow: true,
  });
  const subagent: SubagentRef = { taskId: task.id, agentId: agent.id, agentName: agent.name, title: task.title };
  if (options?.activity) context.report({ ...options.activity, subagent });

  // A subagent's calls stay in its own transcript, except the ones somebody had to approve: the
  // question was asked in the conversation, so the conversation also shows how it went.
  const asked = new Set<string>();
  const inConversation = (activity: ToolActivity): ToolActivity => ({
    ...activity,
    // Occurrence ids have the same shape in every run; this keeps them apart from the chat's own.
    activityId: `${task.id}:${activity.activityId ?? activity.callId}`,
    contentOffset: undefined,
    serverName: `${agent.name} · ${activity.serverName}`,
  });

  const result = await runner.runNow(task, {
    mode: narrower(agent.access, context.mode),
    workspaceConfirmed: context.workspaceConfirmed,
    signal: options?.signal,
    requestApproval: (activity, signal) => {
      asked.add(activity.activityId ?? activity.callId);
      return context.requestApproval(inConversation(activity), signal);
    },
    onActivity: (activity) => {
      if (asked.has(activity.activityId ?? activity.callId) && !activity.awaitingApproval) {
        context.report(inConversation(activity));
      }
    },
  });

  const headline = result.ending ? `${agent.name} stopped: ${result.ending}` : `${agent.name} finished`;
  return {
    ok: result.ending === null,
    text: `${headline}${result.summary ? ` (${result.summary})` : ''}.\n\n${result.content.trim() || '(It wrote nothing.)'}`,
    attempted: true,
  };
}

/**
 * The conversation's tools, plus run_agent when any agent is installed.
 *
 * run_agent calls are independent of each other, so a reply asking for several starts them all.
 */
export function withAgents(runtime: ToolRuntime, context: DelegationContext): ToolRuntime {
  return {
    enabledTools: () => {
      const own = runtime.enabledTools();
      const agents = registry.list();
      return agents.length ? [...own, { serverId: SERVER_ID, serverName: SERVER_NAME, tool: toolDefinition(agents) }] : own;
    },
    callTool: (serverId, toolName, args, options) =>
      serverId === SERVER_ID ? run(args, options, context) : runtime.callTool(serverId, toolName, args, options),
    connectionErrors: () => runtime.connectionErrors?.() ?? [],
    parallelSafe: (serverId, toolName) =>
      serverId === SERVER_ID ? toolName === TOOL_NAME : (runtime.parallelSafe?.(serverId, toolName) ?? false),
  };
}

import type { AccessMode, ChatRequest, Message, StreamCallback, StreamResult, ToolTier } from '../api/types';
import * as mcp from './mcp';
import { buildToolset, decide, denialReason, tierOf, type ToolTarget } from './toolPolicy';

/**
 * The agentic tool-call loop, shared by interactive chat and the orchestrator.
 *
 * It was inline in the chat IPC handler, which made it unreachable from anywhere else and hard
 * wired one approval policy: ask the renderer and wait forever. An unattended orchestrator run
 * has nobody to answer, so approval arrives here as a resolver the caller supplies.
 */

/** How many times the model may call tools and be asked again before we stop. */
export const MAX_TOOL_ROUNDS = 8;

export interface ToolActivity {
  /** Identifies the run these events belong to: a chat message id, or an agent session id. */
  runId: string;
  callId: string;
  serverId: string;
  serverName: string;
  toolName: string;
  tier: ToolTier;
  args: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'denied';
  result?: string;
  awaitingApproval?: boolean;
}

/** Structural, so the loop does not depend on a concrete provider class. */
export interface StreamingProvider {
  stream(
    request: ChatRequest,
    callback: StreamCallback,
    onAlive?: () => void,
    signal?: AbortSignal
  ): Promise<StreamResult>;
}

export interface ToolLoopOptions {
  provider: StreamingProvider;
  request: ChatRequest;
  runId: string;
  mode: AccessMode;
  maxRounds?: number;
  signal?: AbortSignal;
  /** Called with each streamed content fragment, in order. */
  onContent(chunk: string): void;
  /**
   * The server is still there but has nothing to show yet. A turn that is building a tool call
   * produces no content at all until the call is complete, so on a slow model this is the only
   * evidence for minutes at a time that anything is happening.
   */
  onAlive?(): void;
  onActivity(activity: ToolActivity): void;
  /**
   * Decides a call the policy says to ask about. Interactive chat forwards this to the human;
   * an unattended runner answers from its own policy so the turn cannot hang.
   */
  requestApproval(activity: ToolActivity): Promise<boolean>;
}

export interface ToolLoopResult {
  /** Everything the model emitted across every round, concatenated. */
  content: string;
  rounds: number;
  toolCalls: number;
  /** True when the round limit ended the loop rather than the model finishing. */
  stoppedAtLimit: boolean;
}

/** Runs one tool: gates it, reports each state change, and returns the text the model sees. */
async function runOne(
  options: ToolLoopOptions,
  callId: string,
  target: ToolTarget,
  rawArguments: string
): Promise<string> {
  const { runId, mode, onActivity } = options;

  let args: Record<string, unknown> = {};
  try {
    args = rawArguments ? JSON.parse(rawArguments) : {};
  } catch {
    const text = `Antimatter could not read the arguments for ${target.toolName}: ${rawArguments.slice(0, 200)}`;
    onActivity({
      runId,
      callId,
      serverId: target.serverId,
      serverName: target.serverName,
      toolName: target.toolName,
      tier: tierOf(target.toolName),
      args: rawArguments.slice(0, 400),
      status: 'failed',
      result: text,
    });
    return text;
  }

  const base: ToolActivity = {
    runId,
    callId,
    serverId: target.serverId,
    serverName: target.serverName,
    toolName: target.toolName,
    tier: tierOf(target.toolName),
    args: JSON.stringify(args, null, 2),
    status: 'pending',
  };
  const decision = decide(target.toolName, mode);

  if (decision === 'deny') {
    const text = denialReason(target.toolName);
    onActivity({ ...base, status: 'denied', result: text });
    return text;
  }

  if (decision === 'ask') {
    onActivity({ ...base, status: 'pending', awaitingApproval: true });
    const approved = await options.requestApproval(base);
    if (!approved) {
      const text = `${target.toolName} was declined, so nothing ran.`;
      onActivity({ ...base, status: 'denied', awaitingApproval: false, result: text });
      return text;
    }
  }

  onActivity({ ...base, status: 'running', awaitingApproval: false });
  const result = await mcp.callTool(target.serverId, target.toolName, args);
  onActivity({
    ...base,
    status: result.ok ? 'done' : 'failed',
    awaitingApproval: false,
    result: result.text.slice(0, 4000),
  });

  return result.text || (result.ok ? '(the tool returned nothing)' : 'the tool reported an error');
}

/**
 * Streams a turn, executes any tools the model asked for, feeds the results back, and repeats
 * until it answers without calling a tool or the round limit is reached.
 */
export async function runToolLoop(options: ToolLoopOptions): Promise<ToolLoopResult> {
  const maxRounds = options.maxRounds ?? MAX_TOOL_ROUNDS;
  const toolset = options.request.useTools === false ? null : buildToolset(mcp.enabledTools());
  const tools = toolset?.definitions.length ? toolset.definitions : undefined;
  const messages: Message[] = [...options.request.messages];

  let content = '';
  let toolCalls = 0;

  for (let round = 0; round < maxRounds; round += 1) {
    if (options.signal?.aborted) throw new Error('the run was cancelled');

    const result = await options.provider.stream(
      { ...options.request, messages, tools },
      (data) => {
        content += data.content;
        options.onContent(data.content);
      },
      () => options.onAlive?.(),
      options.signal
    );

    if (!result.toolCalls.length || !toolset) {
      return { content, rounds: round + 1, toolCalls, stoppedAtLimit: false };
    }

    messages.push({
      id: `assistant_${round}`,
      role: 'assistant',
      content: result.content,
      toolCalls: result.toolCalls,
    });

    for (const call of result.toolCalls) {
      if (options.signal?.aborted) throw new Error('the run was cancelled');

      const target = toolset.lookup.get(call.function.name);
      const text = target
        ? await runOne(options, call.id, target, call.function.arguments)
        : `Antimatter has no tool named ${call.function.name}.`;
      toolCalls += 1;

      messages.push({ id: call.id, role: 'tool', toolCallId: call.id, name: call.function.name, content: text });
    }
  }

  return { content, rounds: maxRounds, toolCalls, stoppedAtLimit: true };
}

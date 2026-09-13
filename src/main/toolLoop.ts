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

/**
 * The ceiling on tool rounds — a safety net, not the place a turn is expected to end.
 *
 * It used to be 8, which is roughly the length of "set the project up", and a real task is
 * longer than that. A turn asked to build something would be cut off mid-way with its last tool
 * call still warm, and nothing said so except a line at the end of the reply; the model looked
 * like it had given up when it had in fact been stopped.
 *
 * A turn now ends when the model answers without calling a tool (it is finished), or when it is
 * demonstrably going in circles. This number is what is left: the backstop for the case neither
 * of those catches.
 */
export const MAX_TOOL_ROUNDS = 64;

/**
 * The same call, with the same arguments, this many times in a row means it is stuck. Two in a
 * row is ordinary — reading a file again after an edit, retrying a command. Three identical
 * calls with nothing in between is a loop, and no number of further rounds will break it.
 */
const REPEAT_LIMIT = 3;

export type StopReason = 'finished' | 'limit' | 'stalled';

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

/**
 * A message typed while the turn is still running.
 *
 * Steering is not the same as stopping. The turn continues; the note joins the conversation at
 * the next point the model is between things, which is either after its tools have come back or
 * when it was about to finish. "Now" cuts the current generation short instead of waiting for
 * that boundary — what it had already written is kept, because half an answer is still context.
 */
export interface Steering {
  /** Takes the queued message and clears it, or null when nothing is waiting. */
  take(): string | null;
  /** True when someone asked for it to land immediately rather than at the next boundary. */
  pending(): boolean;
  /** Aborts only the stream in flight. The turn itself keeps going. */
  interrupt: AbortSignal;
  /** Re-arms the interrupt for the next round, since an AbortSignal only fires once. */
  rearm(): void;
}

export interface ToolLoopOptions {
  provider: StreamingProvider;
  request: ChatRequest;
  runId: string;
  mode: AccessMode;
  maxRounds?: number;
  signal?: AbortSignal;
  steer?: Steering;
  /**
   * Whether the working directory was chosen by a person. Defaults to true, so an unattended
   * run — whose workspace comes from configuration — is not blocked by an interactive guard.
   */
  workspaceConfirmed?: boolean;
  /** Named in the refusal, so the message can say which directory it means. */
  workspace?: string;
  /**
   * Trims the conversation back into the model's window between rounds.
   *
   * A long agentic turn grows its own context: every tool result is another message, and a few
   * directory listings will fill a window that the opening question fitted into easily. Without
   * this, raising the round ceiling just moves the failure from "stopped early" to "the server
   * refused a prompt that was too long".
   */
  fit?(messages: Message[]): Message[];
  /**
   * Narrows which tools are offered at all, by their bare name. An agent with a short allowlist
   * sees a short toolset, which is the difference between a specialist and a generalist holding
   * back. It can only ever subtract: the policy still gates whatever survives.
   */
  toolFilter?(toolName: string): boolean;
  /** Called with each streamed content fragment, in order. */
  onContent(chunk: string): void;
  /** A steer message was taken up, so the transcript can show where it landed. */
  onSteer?(note: string): void;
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
  /** Why it ended, so the caller can say something more useful than "stopped". */
  reason: StopReason;
  /**
   * The conversation as the model actually saw it, tool calls and results included.
   *
   * The renderer's copy of a thread holds prose only, so a turn that continues an earlier one
   * would otherwise start blind — able to read what it said it did, but not what it did. Handing
   * this back lets the caller keep it and carry on from it.
   */
  transcript: Message[];
}

/** One signal that fires when either of its inputs does; either may be absent. */
function anyOf(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (!a) return b;
  if (!b) return a;
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (a.aborted || b.aborted) controller.abort();
  a.addEventListener('abort', stop, { once: true });
  b.addEventListener('abort', stop, { once: true });
  return controller.signal;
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
  const confirmed = options.workspaceConfirmed ?? true;
  const decision = decide(target.toolName, { mode, workspaceConfirmed: confirmed });

  if (decision === 'deny') {
    const text = denialReason(target.toolName, confirmed, options.workspace);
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
  const offered = options.toolFilter
    ? mcp.enabledTools().filter((entry) => options.toolFilter!(entry.tool.name))
    : mcp.enabledTools();
  const toolset = options.request.useTools === false ? null : buildToolset(offered);
  const tools = toolset?.definitions.length ? toolset.definitions : undefined;
  const messages: Message[] = [...options.request.messages];

  let content = '';
  let toolCalls = 0;
  let steered = 0;
  /** The last few call signatures, for noticing when it is going round in circles. */
  const recent: string[] = [];
  let stalled = false;

  /** Adds a queued steer to the conversation. Returns false when there was nothing waiting. */
  const absorbSteer = (): boolean => {
    const note = options.steer?.take();
    if (!note) return false;
    messages.push({ id: `steer_${steered}`, role: 'user', content: note });
    steered += 1;
    options.onSteer?.(note);
    return true;
  };

  for (let round = 0; round < maxRounds; round += 1) {
    if (options.signal?.aborted) throw new Error('the run was cancelled');

    // The boundary: anything typed while the last round ran joins the conversation here.
    absorbSteer();
    options.steer?.rearm();

    // Keep the turn inside the model's window as its own tool results accumulate.
    if (options.fit) {
      const fitted = options.fit(messages);
      if (fitted.length !== messages.length) {
        messages.length = 0;
        messages.push(...fitted);
      }
    }

    let result: StreamResult;
    let roundContent = '';
    try {
      result = await options.provider.stream(
        { ...options.request, messages, tools },
        (data) => {
          content += data.content;
          roundContent += data.content;
          options.onContent(data.content);
        },
        () => options.onAlive?.(),
        // Either signal ends this stream; only the outer one ends the turn.
        options.steer ? anyOf(options.signal, options.steer.interrupt) : options.signal
      );
    } catch (error) {
      // Cut short to steer: keep what it managed to say, then go round again with the note.
      if (options.steer?.interrupt.aborted && !options.signal?.aborted) {
        if (roundContent.trim()) messages.push({ id: `assistant_${round}`, role: 'assistant', content: roundContent });
        absorbSteer();
        continue;
      }
      throw error;
    }

    if (!result.toolCalls.length || !toolset) {
      // It was about to finish. If something is waiting, this is the moment it is ready for it.
      if (options.steer?.pending()) {
        if (result.content.trim()) messages.push({ id: `assistant_${round}`, role: 'assistant', content: result.content });
        continue;
      }
      // No tool calls means it has said its piece. This is the ordinary end of a turn.
      if (result.content.trim()) messages.push({ id: `assistant_${round}`, role: 'assistant', content: result.content });
      return { content, rounds: round + 1, toolCalls, stoppedAtLimit: false, reason: 'finished', transcript: messages };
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

      // Same tool, same arguments, three times running: it is not going to get anywhere.
      recent.push(`${call.function.name}(${call.function.arguments})`);
      if (recent.length > REPEAT_LIMIT) recent.shift();
      if (recent.length === REPEAT_LIMIT && recent.every((entry) => entry === recent[0])) stalled = true;
    }

    if (stalled) {
      return { content, rounds: round + 1, toolCalls, stoppedAtLimit: false, reason: 'stalled', transcript: messages };
    }
  }

  return { content, rounds: maxRounds, toolCalls, stoppedAtLimit: true, reason: 'limit', transcript: messages };
}

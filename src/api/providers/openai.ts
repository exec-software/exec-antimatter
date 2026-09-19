import { BaseProvider } from './base';
import type { ChatRequest, LivenessCallback, Message, ProviderConfig, StreamCallback, StreamResult, ToolCall } from '../types';
import { toolCallForHistory } from '../toolArguments';
import {
  boundedResponseJson,
  boundedResponseText,
  MAX_PROVIDER_ERROR_BYTES,
  publicProviderEndpoint,
  redactProviderSecrets,
} from './httpBody';

/** A request-time destination override supplied by an app-managed local service. */
export interface PreparedProviderConnection {
  baseUrl: string;
  apiKey: string;
}

/** One streamed tool call, assembled from however many deltas the server splits it across. */
interface PartialToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** Some compatible servers return parsed arguments in a final message instead of JSON text. */
function wireArguments(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Turns an OpenAI error envelope into the useful part of the message. */
function responseError(payload: any): string | null {
  if (!payload?.error) return null;
  const error = payload.error;
  const message = typeof error === 'string' ? error : error.message || JSON.stringify(error);
  const code = typeof error === 'object' && error?.code ? ` (${error.code})` : '';
  return `${message}${code}`;
}

export class OpenAICompatibleProvider extends BaseProvider {
  /** Called as a request opens; the function it returns is called once it is over. */
  constructor(
    config: ProviderConfig,
    private readonly track?: () => () => void,
    private readonly prepare?: () => Promise<PreparedProviderConnection | void>
  ) {
    super(config);
  }

  private endpoint(connection?: PreparedProviderConnection | void): string {
    return `${(connection?.baseUrl ?? this.config.baseUrl).replace(/\/+$/, '')}/chat/completions`;
  }

  /** Tool results and tool calls ride in fields the plain chat path never sets. */
  private wireMessages(messages: Message[]) {
    return messages.map((message) => {
      if (message.role === 'tool') {
        return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
      }
      if (message.toolCalls?.length) {
        // Old persisted transcripts may predate the loop-side repair. Never keep forwarding a
        // truncated JSON fragment: compatible servers otherwise repair/log the same bad call on
        // every request for the rest of the conversation.
        return {
          role: message.role,
          content: message.content || null,
          tool_calls: message.toolCalls.map((call) => toolCallForHistory(call)),
        };
      }
      return { role: message.role, content: message.content };
    });
  }

  private body(request: ChatRequest, stream: boolean): Record<string, unknown> {
    return {
      model: request.model,
      messages: this.wireMessages(request.messages),
      // Only sent when asked for: beholdd v2 accepts temperature omitted or exactly 0, and
      // every other server applies its own default when the field is absent.
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      max_tokens: request.maxTokens ?? 4096,
      stream,
      // Tools only, never tool_choice. beholdd v2 deserializes strictly and accepts exactly
      // model, messages, max_tokens, temperature, tools and stream; tool_choice made it reject
      // the whole request. Every server treats tools as auto-selectable when no choice is
      // given, so sending it bought nothing and broke the one engine we care most about.
      ...(request.tools?.length ? { tools: request.tools } : {}),
    };
  }

  /**
   * One place to turn transport and HTTP failures into messages a person can act on:
   * "fetch failed" alone never says which source was unreachable.
   */
  private async post(
    body: Record<string, unknown>,
    signal?: AbortSignal,
    connection?: PreparedProviderConnection | void
  ): Promise<Response> {
    const url = this.endpoint(connection);
    const apiKey = connection?.apiKey ?? this.config.apiKey;
    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        // Carried into fetch so stopping a turn closes the connection, rather than leaving the
        // server generating tokens nobody will read.
        signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw new Error('the turn was stopped');
      const cause = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
      throw new Error(
        `${this.config.name} did not answer at ${publicProviderEndpoint(url)} ` +
          `(${redactProviderSecrets(cause, apiKey)}). Is the server running?`
      );
    }

    if (!response.ok) {
      const detail = redactProviderSecrets(
        (await boundedResponseText(response, MAX_PROVIDER_ERROR_BYTES).catch(() => '')).trim(),
        apiKey
      );
      throw new Error(
        `${this.config.name} refused the request: ${response.status} ${response.statusText}${detail ? ` — ${detail.slice(0, 400)}` : ''}`
      );
    }

    return response;
  }

  override async chat(chatRequest: ChatRequest, signal?: AbortSignal): Promise<string> {
    const end = this.track?.();
    try {
      // Reserve the source before preparation. A managed-source preflight may need to stop a
      // different local runtime, and that decision must see requests which are preparing as well
      // as requests already on the wire.
      const connection = await this.prepare?.();
      const response = await this.post(this.body(chatRequest, false), signal, connection);
      const data = (await boundedResponseJson(response)) as any;
      const error = responseError(data);
      if (error) throw new Error(`${this.config.name} request failed: ${redactProviderSecrets(error, connection?.apiKey, this.config.apiKey)}`);
      return data.choices?.[0]?.message?.content ?? '';
    } finally {
      end?.();
    }
  }

  override async stream(
    chatRequest: ChatRequest,
    callback: StreamCallback,
    onAlive?: LivenessCallback,
    signal?: AbortSignal
  ): Promise<StreamResult> {
    const end = this.track?.();
    try {
      const connection = await this.prepare?.();
      return await this.streamOnce(chatRequest, callback, onAlive, signal, connection);
    } finally {
      end?.();
    }
  }

  private async streamOnce(
    chatRequest: ChatRequest,
    callback: StreamCallback,
    onAlive?: LivenessCallback,
    signal?: AbortSignal,
    connection?: PreparedProviderConnection | void
  ): Promise<StreamResult> {
    const response = await this.post(this.body(chatRequest, true), signal, connection);

    const partials: PartialToolCall[] = [];
    let content = '';
    let reasoning = '';
    let finishReason: string | undefined;

    /** Applies either a streamed delta or a complete message from a compatible server. */
    const applyPayload = (payload: any): void => {
      const error = responseError(payload);
      if (error) {
        throw new Error(
          `${this.config.name} stream failed: ${redactProviderSecrets(error, connection?.apiKey, this.config.apiKey)}`
        );
      }

      const choice = payload?.choices?.[0];
      const packet = choice?.delta ?? choice?.message;
      if (!packet) return;

      if (typeof choice?.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason;

      if (typeof packet.content === 'string' && packet.content) {
        content += packet.content;
        callback({ id: chatRequest.requestId ?? chatRequest.model, content: packet.content });
      }

      // Not forwarded to the callback: thinking is not the answer, and streaming it into the
      // reply would put it in the transcript as though it were. It is kept so an empty answer
      // can say why it is empty.
      const thought = packet.reasoning_content ?? packet.reasoning;
      if (typeof thought === 'string' && thought) reasoning += thought;

      const calls = Array.isArray(packet.tool_calls) ? packet.tool_calls : [];
      calls.forEach((part: any, position: number) => {
        // Streamed calls carry an index; complete assistant messages ordinarily do not.
        const index = Number.isInteger(part?.index) ? part.index : position;
        const existing = (partials[index] ??= { id: '', name: '', arguments: '' });
        if (part?.id) existing.id = String(part.id);
        if (part?.function?.name) existing.name = String(part.function.name);

        const args = wireArguments(part?.function?.arguments);
        if (args) {
          // A complete message contains the whole value. Deltas contain fragments to append.
          existing.arguments = choice?.delta ? `${existing.arguments}${args}` : args;
        }
      });
    };

    // A few OpenAI-compatible servers accept `stream: true` but still return one ordinary JSON
    // completion. Treat that as a one-frame stream instead of silently producing an empty reply.
    if (!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      const payload = await boundedResponseJson(response);
      applyPayload(payload);
      return { content, toolCalls: this.finishToolCalls(partials), reasoning, finishReason };
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error(`${this.config.name} returned no response body`);

    const decoder = new TextDecoder();
    let buffer = '';
    let done = false;
    let malformedFrames = 0;

    /** Processes one physical SSE line. True means the [DONE] sentinel was reached. */
    const processLine = (line: string): boolean => {
      const trimmed = line.trim();

      // `: keep-alive` and friends. An SSE comment is the server saying it is still working,
      // which during a tool generation is the only thing it will say for a long while.
      if (trimmed.startsWith(':')) {
        onAlive?.();
        return false;
      }

      // The space after the colon is optional in SSE. Some compatible servers omit it.
      if (!trimmed.startsWith('data:')) return false;

      // Any frame at all is a sign of life, including the opening one that carries only a role.
      onAlive?.();
      const data = trimmed.slice(5).trimStart();
      if (data === '[DONE]') return true;
      if (!data) return false;

      let payload: any;
      try {
        payload = JSON.parse(data);
      } catch {
        // One malformed frame must not discard the rest of an otherwise valid stream.
        malformedFrames += 1;
        return false;
      }

      // Keep this outside the JSON parse catch: a real SSE error must reach the caller rather
      // than being mistaken for malformed JSON and then reported as a successful empty answer.
      applyPayload(payload);
      return false;
    };

    const processBuffer = (flush = false): void => {
      const lines = buffer.split('\n');
      buffer = flush ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (processLine(line)) {
          done = true;
          break;
        }
      }
    };

    try {
      while (!done) {
        if (signal?.aborted) throw new Error('the turn was stopped');
        const { done: finished, value } = await reader.read();
        if (finished) {
          // Flush a possibly unterminated final frame and any buffered multi-byte character.
          buffer += decoder.decode();
          processBuffer(true);
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        processBuffer();
      }
    } finally {
      reader.releaseLock();
    }

    // Opening role deltas and other protocol-only frames are valid JSON, but they do not make a
    // completion usable. If malformed frames were the only place the answer could have lived,
    // fail the turn instead of silently recording an empty assistant response.
    const hasMeaningfulPayload = Boolean(content || reasoning || partials.some((partial) => partial?.name));
    if (malformedFrames > 0 && !hasMeaningfulPayload) {
      throw new Error(`${this.config.name} returned malformed streaming data without usable output.`);
    }

    return { content, toolCalls: this.finishToolCalls(partials), reasoning, finishReason };
  }

  private finishToolCalls(partials: PartialToolCall[]): ToolCall[] {
    return partials
      .filter((partial) => partial && partial.name)
      .map((partial, index) => ({
        id: partial.id || `call_${index}`,
        type: 'function' as const,
        function: { name: partial.name, arguments: partial.arguments || '{}' },
      }));
  }
}

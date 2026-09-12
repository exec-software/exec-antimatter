import { BaseProvider } from './base';
import type { ChatRequest, LivenessCallback, Message, StreamCallback, StreamResult, ToolCall } from '../types';

/** One streamed tool call, assembled from however many deltas the server splits it across. */
interface PartialToolCall {
  id: string;
  name: string;
  arguments: string;
}

export class OpenAICompatibleProvider extends BaseProvider {
  private endpoint(): string {
    return `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  /** Tool results and tool calls ride in fields the plain chat path never sets. */
  private wireMessages(messages: Message[]) {
    return messages.map((message) => {
      if (message.role === 'tool') {
        return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
      }
      if (message.toolCalls?.length) {
        return { role: message.role, content: message.content || null, tool_calls: message.toolCalls };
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
  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    const url = this.endpoint();
    let response: Response;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify(body),
        // Carried into fetch so stopping a turn closes the connection, rather than leaving the
        // server generating tokens nobody will read.
        signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw new Error('the turn was stopped');
      const cause = (error as Error & { cause?: Error }).cause?.message ?? (error as Error).message;
      throw new Error(`${this.config.name} did not answer at ${url} (${cause}). Is the server running?`);
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim();
      throw new Error(
        `${this.config.name} refused the request: ${response.status} ${response.statusText}${detail ? ` — ${detail.slice(0, 400)}` : ''}`
      );
    }

    return response;
  }

  override async chat(chatRequest: ChatRequest): Promise<string> {
    const response = await this.post(this.body(chatRequest, false));
    const data = await response.json();
    return data.choices?.[0]?.message?.content ?? '';
  }

  override async stream(
    chatRequest: ChatRequest,
    callback: StreamCallback,
    onAlive?: LivenessCallback,
    signal?: AbortSignal
  ): Promise<StreamResult> {
    const response = await this.post(this.body(chatRequest, true), signal);

    const reader = response.body?.getReader();
    if (!reader) throw new Error(`${this.config.name} returned no response body`);

    const decoder = new TextDecoder();
    const partials: PartialToolCall[] = [];
    let buffer = '';
    let content = '';
    let done = false;

    try {
      while (!done) {
        if (signal?.aborted) throw new Error('the turn was stopped');
        const { done: finished, value } = await reader.read();
        if (finished) break;

        buffer += decoder.decode(value, { stream: true });

        // Process SSE lines
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();

          // `: keep-alive` and friends. An SSE comment is the server saying it is still working,
          // which during a tool generation is the only thing it will say for a long while.
          if (trimmed.startsWith(':')) {
            onAlive?.();
            continue;
          }
          if (!trimmed.startsWith('data: ')) continue;

          // Any frame at all is a sign of life, including the opening one that carries only a role.
          onAlive?.();
          const data = trimmed.slice(6);
          if (data === '[DONE]') {
            done = true;
            break;
          }

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices?.[0]?.delta;

            if (delta?.content) {
              content += delta.content;
              callback({ id: chatRequest.requestId ?? chatRequest.model, content: delta.content });
            }

            // Tool calls arrive in fragments keyed by index; the name lands once, arguments accumulate.
            for (const part of delta?.tool_calls ?? []) {
              const index = part.index ?? 0;
              const existing = (partials[index] ??= { id: '', name: '', arguments: '' });
              if (part.id) existing.id = part.id;
              if (part.function?.name) existing.name = part.function.name;
              if (part.function?.arguments) existing.arguments += part.function.arguments;
            }
          } catch {
            // Skip malformed JSON
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const toolCalls: ToolCall[] = partials
      .filter((partial) => partial && partial.name)
      .map((partial, index) => ({
        id: partial.id || `call_${index}`,
        type: 'function' as const,
        function: { name: partial.name, arguments: partial.arguments || '{}' },
      }));

    return { content, toolCalls };
  }
}

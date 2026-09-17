export type Role = 'user' | 'assistant' | 'system' | 'tool';

/** What a tool is allowed to do, which is what the permission modes gate on. */
export type ToolTier = 'read' | 'write' | 'danger';

export type AccessMode = 'read' | 'ask' | 'full';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  /** Set on an assistant turn that asked for tools. */
  toolCalls?: ToolCall[];
  /** Set on a tool result, linking it back to the call it answers. */
  toolCallId?: string;
  name?: string;
}

export interface ChatRequest {
  messages: Message[];
  model: string;
  providerId: string;
  requestId?: string;
  /**
   * Id of the assistant row that will display this response. It need not be the request id
   * (the floating environment assistant uses different ids), so transcript continuity must not
   * infer one from the other.
   */
  responseMessageId?: string;
  /** The conversation this turn belongs to, so its carbon is one file rather than nine. */
  threadId?: string;
  temperature?: number;
  maxTokens?: number;
  tools?: ToolDefinition[];
  /** Defaults to 'ask' when the renderer doesn't say. */
  accessMode?: AccessMode;
  /** Set false to talk to the model without offering any tools. */
  useTools?: boolean;
}

export interface StreamResult {
  content: string;
  toolCalls: ToolCall[];
  /**
   * A reasoning model's thinking, which servers send as `reasoning_content` beside the answer.
   *
   * Kept because a reply can be entirely this: the model spends its whole output budget thinking
   * and is cut off before writing an answer. Without it that arrives as an empty string and is
   * indistinguishable from a model with nothing to say.
   */
  reasoning?: string;
  /** The server's `finish_reason`: 'stop', 'length', 'tool_calls'. */
  finishReason?: string;
}

export interface Model {
  id: string;
  name: string;
  contextWindow?: number;
  /**
   * Whether this model can be shown a picture, as its own server reported it. Undefined means
   * the server did not say, which is not the same as no — see probe.ts.
   */
  vision?: boolean;
}

export interface ProviderConfig {
  id: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  models: Model[];
  supportsStreaming: boolean;
}

export type StreamCallback = (data: { id: string; content: string }) => void;

/**
 * Called whenever the server proves it is still there without having produced a token —
 * an SSE keepalive, or a frame carrying no content.
 *
 * This matters more than it sounds. A model generating a tool call emits nothing at all until
 * the whole call is built and validated, so on a slow engine a healthy turn can be silent for
 * minutes, and silence is indistinguishable from a hang. The servers already say they are alive;
 * before this, Antimatter parsed those lines and threw them away.
 */
export type LivenessCallback = () => void;

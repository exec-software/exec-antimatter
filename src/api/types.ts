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
}

export interface Model {
  id: string;
  name: string;
  contextWindow?: number;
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

export type Role = 'user' | 'assistant' | 'system';

export interface Message {
  id: string;
  role: Role;
  content: string;
}

export interface ChatRequest {
  messages: Message[];
  model: string;
  providerId: string;
  requestId?: string;
  temperature?: number;
  maxTokens?: number;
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

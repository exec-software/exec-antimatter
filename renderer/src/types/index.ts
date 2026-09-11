export type Role = 'user' | 'assistant' | 'system';

export interface Message {
  id: string;
  role: Role;
  content: string;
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

export interface Thread {
  id: string;
  title: string;
  messages: Message[];
  projectId: string;
  createdAt: number;
  providerId?: string;
  modelId?: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
}

export interface PinnedConversation {
  id: string;
  threadId: string;
  messageId: string;
  snippet: string;
  sourceName: string;
  createdAt: number;
}

export interface StreamData {
  id: string;
  content: string;
}

declare global {
  interface Window {
    electronAPI: {
      providers: {
        list(): Promise<ProviderConfig[]>;
        add(config: ProviderConfig): Promise<boolean>;
        remove(id: string): Promise<boolean>;
      };
      chat: {
        complete(request: any): Promise<string>;
        startStream(request: any): Promise<void>;
      };
      onStreamData(callback: (data: StreamData) => void): () => void;
    };
  }
}

export type Role = 'user' | 'assistant' | 'system';

export interface Message {
  id: string;
  role: Role;
  content: string;
}

export interface Model {
  id: string;
  friendlyName: string;
}

export interface Provider {
  id: string;
  name: string;
  models: Model[];
}

export interface Thread {
  id: string;
  title: string;
  messages: Message[];
  providerId?: string;
  modelId?: string;
}

import type { ChatRequest, Message, Model, ProviderConfig, StreamCallback } from '../types';

export abstract class BaseProvider {
  protected config: ProviderConfig;
  
  constructor(config: ProviderConfig) {
    this.config = config;
  }
  
  getName(): string {
    return this.config.name;
  }
  
  getModels(): Model[] {
    return this.config.models;
  }
  
  abstract chat(messages: Message[]): Promise<string>;
  abstract stream(request: ChatRequest, callback: StreamCallback): Promise<void>;
}

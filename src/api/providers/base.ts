import type { ChatRequest, LivenessCallback, Model, ProviderConfig, StreamCallback, StreamResult } from '../types';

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

  abstract chat(request: ChatRequest, signal?: AbortSignal): Promise<string>;
  abstract stream(
    request: ChatRequest,
    callback: StreamCallback,
    onAlive?: LivenessCallback,
    signal?: AbortSignal
  ): Promise<StreamResult>;
}

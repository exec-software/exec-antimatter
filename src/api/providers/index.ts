import type { ProviderConfig } from '../types';
import { OpenAICompatibleProvider } from './openai';

/**
 * The live registry of configured sources. Persistence belongs to the main process
 * (src/main/sourceStore.ts); this class only turns configs into callable providers.
 */
export class ProviderManager {
  private providers = new Map<string, OpenAICompatibleProvider>();
  private configs = new Map<string, ProviderConfig>();
  /**
   * Requests in flight per source. Kept here rather than on a provider, because re-saving a source
   * replaces its provider object while a stream on the old one is still running.
   */
  private active = new Map<string, number>();

  static fromConfigs(configs: ProviderConfig[]): ProviderManager {
    const manager = new ProviderManager();
    configs.forEach((config) => manager.addConfig(config));
    return manager;
  }

  addConfig(config: ProviderConfig) {
    this.providers.set(config.id, new OpenAICompatibleProvider(config, () => this.begin(config.id)));
    this.configs.set(config.id, config);
  }

  private begin(id: string): () => void {
    this.active.set(id, (this.active.get(id) ?? 0) + 1);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const left = (this.active.get(id) ?? 1) - 1;
      if (left > 0) this.active.set(id, left);
      else this.active.delete(id);
    };
  }

  /** True while a completion or stream is open against this source. */
  busy(id: string): boolean {
    return (this.active.get(id) ?? 0) > 0;
  }

  getConfig(id: string): ProviderConfig | undefined {
    return this.configs.get(id);
  }

  getProvider(id: string): OpenAICompatibleProvider | undefined {
    return this.providers.get(id);
  }

  removeProvider(id: string): boolean {
    this.configs.delete(id);
    return this.providers.delete(id);
  }

  listProviders(): ProviderConfig[] {
    return Array.from(this.configs.values());
  }
}

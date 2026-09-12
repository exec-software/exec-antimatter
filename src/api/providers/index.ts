import type { ProviderConfig } from '../types';
import { OpenAICompatibleProvider } from './openai';

/**
 * The live registry of configured sources. Persistence belongs to the main process
 * (src/main/sourceStore.ts); this class only turns configs into callable providers.
 */
export class ProviderManager {
  private providers = new Map<string, OpenAICompatibleProvider>();
  private configs = new Map<string, ProviderConfig>();

  static fromConfigs(configs: ProviderConfig[]): ProviderManager {
    const manager = new ProviderManager();
    configs.forEach((config) => manager.addConfig(config));
    return manager;
  }

  addConfig(config: ProviderConfig) {
    this.providers.set(config.id, new OpenAICompatibleProvider(config));
    this.configs.set(config.id, config);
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

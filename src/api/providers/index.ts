import type { ProviderConfig } from '../types';
import { OpenAICompatibleProvider } from './openai';

export class ProviderManager {
  private providers: Map<string, InstanceType<typeof OpenAICompatibleProvider>> = new Map();

  addDefaultProviders() {
    const defaults = this.getDefaultConfigs();
    defaults.forEach(config => this.addConfig(config));
  }

  getDefaultConfigs(): ProviderConfig[] {
    return []; // User-configurable - no hardcoded defaults for privacy
  }

  addConfig(config: ProviderConfig) {
    const provider = new OpenAICompatibleProvider(config);
    this.providers.set(config.id, provider as unknown as InstanceType<typeof OpenAICompatibleProvider>);
  }

  getConfig(id: string): ProviderConfig | undefined {
    return this.providers.get(id)?.config;
  }

  getProvider(id: string) {
    return this.providers.get(id);
  }

  removeProvider(id: string): boolean {
    return this.providers.delete(id);
  }

  listProviders(): ProviderConfig[] {
    return Array.from(this.providers.values()).map(p => p.config);
  }

  static loadFromStorage(): ProviderManager {
    const manager = new ProviderManager();
    if (typeof localStorage === 'undefined') return manager;

    const stored = localStorage.getItem('antimatter_providers');
    if (stored) {
      try {
        const configs = JSON.parse(stored) as ProviderConfig[];
        configs.forEach(config => manager.addConfig(config));
      } catch {
        // Invalid storage, start fresh
      }
    }
    return manager;
  }

  saveToStorage() {
    if (typeof localStorage === 'undefined') return;

    const configs = this.listProviders();
    localStorage.setItem('antimatter_providers', JSON.stringify(configs));
  }
}

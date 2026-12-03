import type {
  AntimatterPlugin,
  PluginActionDef,
  PluginMenuDef,
  PluginSettingsDef,
  PluginToolbarDef,
  ToolWindowAnchor,
  ToolWindowDef,
} from './types';

/**
 * The plugin registry.
 *
 * Registration is a module-load side effect rather than a discovery pass, because everything
 * ships in the bundle today. What matters is that the shell reads plugins through this and
 * knows nothing about any particular one — the built-in panels register the same way Snitch
 * does, which is the only way to be sure the contribution points actually work.
 */

export interface PluginRegistrySnapshot {
  readonly plugins: readonly AntimatterPlugin[];
  readonly actions: readonly PluginActionDef[];
  readonly menus: readonly PluginMenuDef[];
  readonly toolbars: readonly PluginToolbarDef[];
  readonly settings: readonly PluginSettingsDef[];
  readonly toolWindows: readonly ToolWindowDef[];
}

type ExclusiveContribution = 'actions' | 'toolbars' | 'settings' | 'toolWindows';
const exclusiveContributions: Record<ExclusiveContribution, string> = {
  actions: 'action',
  toolbars: 'toolbar',
  settings: 'settings section',
  toolWindows: 'tool window',
};

const listeners = new Set<() => void>();
let registry = createSnapshot([]);

function compareIds(first: string, second: string): number {
  if (first === second) return 0;
  return first < second ? -1 : 1;
}

function byOrder(first: { id: string; order?: number }, second: { id: string; order?: number }): number {
  return (first.order ?? 0) - (second.order ?? 0) || compareIds(first.id, second.id);
}

function mergeMenus(plugins: readonly AntimatterPlugin[]): PluginMenuDef[] {
  const contributions = plugins.flatMap((plugin) =>
    (plugin.menus ?? []).map((menu) => ({ pluginId: plugin.id, menu })),
  );
  contributions.sort((first, second) => byOrder(first.menu, second.menu) || compareIds(first.pluginId, second.pluginId));

  const groups = new Map<string, { menu: PluginMenuDef; actions: Set<string> }>();
  for (const { menu } of contributions) {
    let group = groups.get(menu.id);
    if (!group) {
      group = { menu, actions: new Set() };
      groups.set(menu.id, group);
    }
    for (const action of menu.actions) group.actions.add(action);
  }

  return Array.from(groups.values(), ({ menu, actions }) =>
    Object.freeze({ ...menu, actions: Object.freeze([...actions]) }),
  );
}

function createSnapshot(plugins: AntimatterPlugin[]): PluginRegistrySnapshot {
  return Object.freeze({
    plugins: Object.freeze(plugins),
    actions: Object.freeze(plugins.flatMap((plugin) => plugin.actions ?? [])),
    menus: Object.freeze(mergeMenus(plugins)),
    toolbars: Object.freeze(plugins.flatMap((plugin) => plugin.toolbars ?? []).sort(byOrder)),
    settings: Object.freeze(plugins.flatMap((plugin) => plugin.settings ?? []).sort(byOrder)),
    toolWindows: Object.freeze(plugins.flatMap((plugin) => plugin.toolWindows ?? [])),
  });
}

function validateContributions(candidate: AntimatterPlugin): void {
  const existing = registry.plugins.filter((plugin) => plugin.id !== candidate.id);
  for (const key of Object.keys(exclusiveContributions) as ExclusiveContribution[]) {
    const owners = new Map<string, string>();
    for (const plugin of [...existing, candidate]) {
      for (const { id } of plugin[key] ?? []) {
        const owner = owners.get(id);
        if (owner !== undefined) {
          throw new Error(`Duplicate plugin ${exclusiveContributions[key]} ID "${id}" in "${plugin.id}" (already declared by "${owner}")`);
        }
        owners.set(id, plugin.id);
      }
    }
  }
}

export function registerPlugin(plugin: AntimatterPlugin): AntimatterPlugin {
  validateContributions(plugin);
  const plugins = [...registry.plugins];
  const existing = plugins.findIndex((entry) => entry.id === plugin.id);
  if (existing === -1) plugins.push(plugin);
  else plugins[existing] = plugin;
  registry = createSnapshot(plugins);
  for (const listener of listeners) listener();
  return plugin;
}

export const getPluginRegistry = (): PluginRegistrySnapshot => registry;

export function subscribePluginRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const listPlugins = (): AntimatterPlugin[] => [...registry.plugins];

export const toolWindows = (): ToolWindowDef[] => [...registry.toolWindows];

export const toolWindowsAt = (anchor: ToolWindowAnchor): ToolWindowDef[] =>
  registry.toolWindows.filter((window) => window.anchor === anchor);

export const findToolWindow = (id: string): ToolWindowDef | undefined =>
  registry.toolWindows.find((window) => window.id === id);

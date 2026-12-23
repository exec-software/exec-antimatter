/**
 * A plugin's actions, in the palette.
 *
 * **Registration module, not a components module** (LAM-0006): it exports no component, so Fast
 * Refresh has nothing to complain about.
 *
 * The legacy shell gives a plugin two places to put an action: the menu bar across the top and a
 * toolbar beside the workspace or the chat. Lambda draws neither -- that is the whole point of
 * it -- so without this a plugin that contributes only actions is installed, enabled, running
 * and completely unreachable. The panels were adopted months ago (`plugin-packages.ts`); the
 * actions were not, and nobody noticed because the demo plugins all contribute panels.
 *
 * The palette is the honest destination. A menu is a list of named things you can do, searched
 * by eye; the palette is a list of named things you can do, searched by typing. Reinterpreting
 * one as the other loses the grouping -- which menu an action sat under -- so the menu's title
 * becomes the command's category, and the grouping survives as something you can filter by.
 */
import { type Command, adoptCommands } from '../core/commands';
import { showToast } from '../../renderer/src/toasts';
import type { PluginRegistrySnapshot } from '../../renderer/src/plugins/registry';
import type { PluginActionContext, PluginActionDef } from '../../renderer/src/plugins/types';

const SOURCE = 'plugins';

/** A plugin's own predicate, which is allowed to throw and is not allowed to take the palette with it. */
function allows(condition: PluginActionDef['visible'], host: PluginActionContext): boolean {
  try {
    return condition?.(host) ?? true;
  } catch {
    return false;
  }
}

/**
 * Which menu or toolbar an action was contributed to, so the palette can say where it came from.
 *
 * An action may appear in several; the first is used, because a category is a label and not a
 * taxonomy, and "Snitch · Tools" reads worse than either half of it.
 */
function placeOf(registry: PluginRegistrySnapshot, id: string): string {
  for (const menu of registry.menus) if (menu.actions.includes(id)) return menu.title;
  for (const toolbar of registry.toolbars) if ((toolbar.actions ?? []).includes(id)) return toolbar.title;
  return 'Plugins';
}

export function adoptPluginActions(
  registry: PluginRegistrySnapshot,
  host: PluginActionContext & { runAction(id: string): Promise<boolean> },
): void {
  const list: Command[] = registry.actions.map((action) => ({
    id: `plugin.${action.id}`,
    title: action.title,
    description: action.description ?? `Contributed by a plugin, under ${placeOf(registry, action.id)}.`,
    category: placeOf(registry, action.id),
    keywords: ['plugin', 'action', ...action.title.toLowerCase().split(/\s+/)],
    /*
      Asked of the live host rather than of a snapshot taken when this ran: a plugin's `enabled`
      is usually a question about right now -- is something selected, is a run in flight -- and
      an answer cached at adoption time would offer commands that cannot run, which LAM reads as
      broken rather than as simple.
    */
    available: () => allows(action.visible, host) && allows(action.enabled, host),
    run: () => {
      /*
        Fire and report. The palette's effect model is synchronous operations on the lattice, and
        a plugin action is neither synchronous nor about the lattice, so the command applies
        nothing and the action's own outcome arrives as a toast -- the same toast the menu bar
        raises, from the same failure paths, because it is the same call.
      */
      void (async () => {
        try {
          if (!await host.runAction(action.id)) {
            showToast({ tone: 'warning', title: `${action.title} is unavailable`, key: `plugin-action:${action.id}` });
          }
        } catch (error) {
          showToast({
            tone: 'danger',
            title: `${action.title} failed`,
            body: error instanceof Error ? error.message : String(error),
            key: `plugin-action:${action.id}`,
          });
        }
      })();
      return {};
    },
  }));
  adoptCommands(SOURCE, list);
}

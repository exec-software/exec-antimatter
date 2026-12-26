/**
 * What a plugin contributes that is not a panel and not an action.
 *
 * **Components only** (LAM-0006): nothing here is registered, so this module stays hot-swappable.
 *
 * A plugin's actions became commands, because an action is a named thing you can do and that is
 * what a palette is a list of. A toolbar may also carry a component of its own -- arbitrary
 * markup the plugin draws itself -- and a component is not a named thing you can do, so it has
 * no command to be. In the legacy shell those components sit in a strip beside the workspace or
 * above the chat. Lambda draws no strips, so without this a plugin that contributes one would
 * be installed, enabled and showing nothing.
 *
 * One atom, with the location as a setting, rather than three atoms: the three strips differ
 * only in which contributions they collect, and a catalogue with three near-identical entries
 * makes the reader do the disambiguating.
 */
import { PluginToolbar } from '../../../renderer/src/plugins/actionSurfaces';
import type { PluginToolbarLocation } from '../../../renderer/src/plugins/types';

const LOCATIONS: readonly PluginToolbarLocation[] = ['workspace', 'chat', 'developer'];

export function PluginStrip({ props }: { props: Record<string, unknown> }) {
  const asked = String(props.where ?? 'workspace') as PluginToolbarLocation;
  const where = LOCATIONS.includes(asked) ? asked : 'workspace';
  return (
    <div className="lam-hosted flex h-full min-h-0 w-full min-w-0 flex-col overflow-auto p-1">
      <PluginToolbar location={where} />
      {/*
        `PluginToolbar` renders nothing when nothing is contributed there, which is right in a
        strip and wrong in a card: an empty card with no explanation reads as a card that is
        broken. The card says which strip it is and that it is empty, so the answer to "why is
        this blank" is on the blank thing.
      */}
      <p className="pointer-events-none mt-1 text-[10px] lam-dim">
        Anything a plugin adds to the {where} strip appears here.
      </p>
    </div>
  );
}

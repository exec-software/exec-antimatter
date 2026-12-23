/**
 * Every plugin is already a package. It just never said so.
 *
 * A plugin declares an id, a name, a version, a description and the panels it contributes. A
 * Lambda package is an id, a title, who made it, a sentence, a version, blocks and views. Those
 * are the same list, so this derives one from the other rather than asking sixteen plugin
 * authors to write their manifest a second time in a different shape.
 *
 * ## Why derived rather than written down
 *
 * The alternative was sixteen entries in `installed.ts`, which would have worked this afternoon
 * and been wrong by the next plugin. Topology stays out of the repository: a plugin that does
 * not exist yet gets a package the moment it registers, with no edit here, and a plugin that is
 * switched off takes its package with it.
 *
 * It also keeps the launcher honest about what it is looking at. Before this, the thirteen real
 * plugins -- the ones a person actually uses -- were all filed under "loose pieces, registered
 * by something that has not described itself", while the two packages that *had* described
 * themselves were the two written by hand in this repository. The screen whose job is answering
 * "what is installed here" was listing the demo and hiding the application.
 *
 * ## What is lost in the derivation, and left alone
 *
 * A plugin's panels have no declared relationship to each other. Snitch contributes a pipeline
 * and a list; whether those belong side by side, stacked, or one at a time is a judgement its
 * author never had to make, because the current interface anchors each panel to a fixed place.
 * So the default view tiles them evenly and says so. Guessing better would mean inventing a
 * layout the author did not choose and presenting it as theirs.
 */
import { type Lattice, emptyLattice } from '../core/lattice';
import { type Block, type Package, install, packages, uninstall } from '../core/packages';
import { listPlugins } from '../../renderer/src/plugins/registry';
import type { AntimatterPlugin, ToolWindowDef } from '../../renderer/src/plugins/types';

/** The id a tool window gets as an atom, which `registry.tsx` decides. Kept in step by hand. */
const atomIdOf = (definition: ToolWindowDef): string => `panel.${definition.id}`;

const blockOf = (definition: ToolWindowDef): Block => ({
  id: definition.id,
  atom: atomIdOf(definition),
  title: definition.title,
  does: definition.description ?? `The ${definition.title} panel.`,
});

/**
 * One card per panel, tiled.
 *
 * Columns before rows, and never more than three across, because a panel squeezed below about a
 * third of the width stops being readable -- which is the same minimum the panels themselves
 * declare, arrived at from the other direction.
 */
export function pluginLattice(plugin: AntimatterPlugin): Lattice {
  const panels = plugin.toolWindows ?? [];
  const across = Math.min(panels.length, panels.length > 4 ? 3 : 2);
  const down = Math.max(1, Math.ceil(panels.length / Math.max(across, 1)));
  const margin = 0.03;
  const width = (1 - margin * (across + 1)) / Math.max(across, 1);
  const height = (1 - margin * (down + 1)) / down;

  return {
    ...emptyLattice(`plugin.${plugin.id}`, plugin.name),
    root: {
      kind: 'field',
      id: `f-${plugin.id}`,
      placements: panels.map((panel, index) => {
        const column = index % across;
        const row = Math.floor(index / across);
        return {
          x: margin + column * (width + margin),
          y: margin + row * (height + margin),
          width,
          height,
          z: index + 1,
          molecule: {
            id: `m-${panel.id}`,
            title: panel.title,
            atoms: [{ id: `a-${panel.id}`, atom: atomIdOf(panel), props: {} }],
          },
        };
      }),
    },
  };
}

/**
 * The title a plugin's package gets, which is its name unless somebody already has it.
 *
 * Two rows reading "Antimatter" in a list of installed things look like a bug, and one of them
 * really is called that: the plugin contributing the Inference panel is named Antimatter, and so
 * is the hand-written package for chat. Both names are correct, which is why neither can simply
 * be changed here.
 *
 * The sentence under each does the real work of telling them apart. The id is a last resort,
 * added only on a collision, because it is the one name the system guarantees is unique.
 */
function titleFor(plugin: AntimatterPlugin, taken: (title: string) => boolean): string {
  return taken(plugin.name) ? `${plugin.name} (${plugin.id})` : plugin.name;
}

export function packageOfPlugin(
  plugin: AntimatterPlugin,
  taken: (title: string) => boolean = () => false,
): Package | null {
  const panels = plugin.toolWindows ?? [];
  // A plugin that contributes only actions or settings is real, and has nothing to place. It
  // would be an empty shelf in a screen about things you can put on a surface.
  if (panels.length === 0) return null;
  return {
    id: `plugin.${plugin.id}`,
    title: titleFor(plugin, taken),
    /*
      Not a guess. A plugin registers as a module-load side effect from this bundle -- the
      registry says so, and there is no loader for anything else -- so every plugin that can
      exist today was written here. The moment that stops being true, `AntimatterPlugin` needs an
      author field and this needs to read it, because provenance is the one thing on this screen
      a person is entitled to take at face value.
    */
    by: 'Antimatter',
    says: plugin.description,
    version: plugin.version,
    blocks: panels.map(blockOf),
    views: [{
      id: `plugin.${plugin.id}.all`,
      title: panels.length === 1 ? plugin.name : `All of ${plugin.name}`,
      says: panels.length === 1
        ? `${panels[0].title}, on its own.`
        : `All ${panels.length} of its panels, tiled evenly. They have no declared arrangement, so this is a starting point rather than its author's layout.`,
      build: () => pluginLattice(plugin),
      default: true,
    }],
  };
}

/** Ids installed last time, so a plugin switched off does not leave its package behind. */
let derived: string[] = [];

/**
 * Read the plugin registry and install a package for each.
 *
 * Called wherever `adoptPluginToolWindows` is -- at shell start, and again whenever the plugin
 * registry changes, because a plugin can be switched on while Lambda is open. Installing is not
 * a one-time event at startup; that assumption is what made the launcher list nothing.
 */
export function installPluginPackages(): void {
  const next: string[] = [];
  /*
    Titles already spoken for, by a hand-written package or by a plugin read earlier in this
    pass. What this pass installed last time does not count: a plugin would otherwise collide
    with its own previous package and gain a suffix, then keep it, and every plugin would end up
    qualified after the first time the registry changed.
  */
  const titles = new Set(
    packages().filter((pack) => !derived.includes(pack.id)).map((pack) => pack.title),
  );
  for (const plugin of listPlugins()) {
    const pack = packageOfPlugin(plugin, (title) => titles.has(title));
    if (!pack) continue;
    install(pack);
    titles.add(pack.title);
    next.push(pack.id);
  }
  for (const id of derived) if (!next.includes(id)) uninstall(id);
  derived = next;
}

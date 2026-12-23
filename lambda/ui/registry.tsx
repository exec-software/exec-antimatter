/**
 * The atom registry: ids bound to things that draw.
 *
 * Deliberately on this side of the line from `lambda/core/atom.ts`. The spec — name, description,
 * keywords, schema — is data an agent reads and Antimatter Next parses; the component is a React
 * detail of this renderer. Keeping them apart is what lets the catalogue be answered over IPC or
 * from Matrix without dragging a component tree along.
 */
import type { ReactNode } from 'react';
import { PluginContributionBoundary } from '../../renderer/src/plugins/PluginContributionBoundary';
import { toolWindows } from '../../renderer/src/plugins/registry';
import type { ToolWindowDef } from '../../renderer/src/plugins/types';
import { type AtomInstance } from '../core/lattice';
import { type AtomSpec, resolveProps } from '../core/atom';

export interface AtomRenderProps {
  instance: AtomInstance;
  spec: AtomSpec;
  /** Props after defaults and clamping. Never the raw stored props. */
  props: Record<string, unknown>;
  /** True when the cell is too small for the atom's own minimum; draw a summary or nothing. */
  cramped: boolean;
}

export type AtomRenderer = (props: AtomRenderProps) => ReactNode;

interface Entry {
  spec: AtomSpec;
  render: AtomRenderer;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let snapshot: AtomSpec[] = [];

function publish(): void {
  snapshot = [...entries.values()]
    .map((entry) => entry.spec)
    .sort((first, second) => first.category.localeCompare(second.category) || first.title.localeCompare(second.title));
  for (const listener of listeners) listener();
}

export function registerAtom(spec: AtomSpec, render: AtomRenderer): AtomSpec {
  // Last registration wins rather than throwing: a module reloaded during development must not
  // leave the surface in a state where the only fix is a restart.
  entries.set(spec.id, { spec, render });
  publish();
  return spec;
}

export const catalogue = (): AtomSpec[] => snapshot;
export const atomSpec = (id: string): AtomSpec | undefined => entries.get(id)?.spec;
export const subscribeCatalogue = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/**
 * Draws one atom instance.
 *
 * Every atom is wrapped, including the native ones. A surface where any single panel can take
 * down the whole arrangement is not one anybody will trust with their layout, and an adapted
 * plugin panel is being asked to render somewhere its author never tried.
 */
export function renderAtom(instance: AtomInstance, cramped: boolean): ReactNode {
  const entry = entries.get(instance.atom);
  if (!entry) {
    return (
      <span role="alert" className="block px-2 py-1 text-xs text-ink-3">
        No atom named <code>{instance.atom}</code> is registered. It may belong to a plugin that is
        switched off.
      </span>
    );
  }
  const { props } = resolveProps(entry.spec.accepts, instance.props);
  return (
    <PluginContributionBoundary label={entry.spec.title} resetKey={instance.id}>
      {entry.render({ instance, spec: entry.spec, props, cramped })}
    </PluginContributionBoundary>
  );
}

/**
 * Brings the existing plugin tool windows in as atoms.
 *
 * This is how "every part of Antimatter becomes an atom" happens without rewriting any of it. A
 * tool window already declares an id, a title, an icon, a description and a size, which is most
 * of an atom spec; what it does not declare is a props schema, so adapted atoms accept nothing
 * and are marked `adapted` so the catalogue does not imply a uniformity it has not earned yet.
 *
 * Called once at shell start and again whenever the plugin registry changes, since a plugin can
 * be switched on while Lambda is open.
 */
/** Tool window ids that a registered native atom has claimed. */
function superseded(): Set<string> {
  const claimed = new Set<string>();
  for (const spec of catalogue()) {
    for (const id of spec.supersedes ?? []) claimed.add(id);
  }
  return claimed;
}

export function adoptPluginToolWindows(): void {
  const claimed = superseded();
  for (const definition of toolWindows()) {
    if (claimed.has(definition.id)) continue;
    adoptToolWindow(definition);
  }
}

/**
 * Which drawer an adapted panel goes in.
 *
 * You should be able to go to System and find the activity monitor, rather than scroll one
 * undifferentiated list of everything the application happens to contain. A tool window does not
 * declare a category -- it never needed one, because the current interface anchors each panel to a
 * fixed place instead -- so this maps the ones that exist and falls back for the rest. The honest
 * fix is a `category` on ToolWindowDef, and that belongs in the plugin API rather than here.
 */
const PANEL_CATEGORIES: { match: RegExp; category: string }[] = [
  { match: /^(terminal|vitals|snitch)\b/, category: 'System' },
  { match: /^(inference|model-?studio|nib)/i, category: 'Models' },
  { match: /^(agents|tasks|roster|goetic|code-review|fixes|reply)/, category: 'Work' },
  { match: /^(preview|3d|doom)/i, category: 'Media' },
];

function categoryFor(id: string, title: string): string {
  // Tool window ids are sometimes qualified ("terminal.shell") and sometimes bare ("doom"), and
  // sometimes the id says nothing useful at all -- the sources panel is called "Inference" and
  // identified as neither -- so the title is tried too.
  const name = id.includes('.') ? id.slice(id.indexOf('.') + 1) : id;
  for (const { match, category } of PANEL_CATEGORIES) {
    if (match.test(name) || match.test(id) || match.test(title)) return category;
  }
  return 'Panels';
}

function adoptToolWindow(definition: ToolWindowDef): void {
  const width = definition.floatSize?.width ?? definition.defaultSize ?? 420;
  const height = definition.floatSize?.height ?? 320;
  registerAtom(
    {
      id: `panel.${definition.id}`,
      title: definition.title,
      description: definition.description
        ?? `The ${definition.title} panel, as it appears in the current interface.`,
      keywords: ['panel', 'plugin', definition.anchor],
      category: categoryFor(definition.id, definition.title),
      origin: 'adapted',
      accepts: {},
      size: {
        // Turn the plugin's pixel sizes into fractions of a notional 1600×1000 surface. A float
        // size is what its author thought it needed, which is a better starting guess than one
        // number for everything.
        width: Math.min(Math.max(width / 1600, 0.15), 1),
        height: Math.min(Math.max(height / 1000, 0.15), 1),
        minPixels: { width: 220, height: 140 },
      },
      // A panel holds the app's own state, so two of them on screen would be two views of one
      // thing competing over it. Gauges are repeatable; panels are not.
      repeatable: false,
    },
    () => definition.render({ floating: false, visible: true }),
  );
}

/** Drops every registration. Tests, and a development reload that re-runs the bootstrap. */
export function resetAtoms(): void {
  entries.clear();
  publish();
}

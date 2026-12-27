/**
 * What this surface can be asked to do, as a list.
 *
 * The palette is thin on purpose. Nearly every command is one `Operation`, which is the whole
 * point of LAM-0001: because the arrangement only ever changes one way, a command palette, a
 * dragged divider and an agent's instruction are the same act expressed three ways, and the
 * palette needs no privileged path of its own.
 *
 * A command is declared here, without React, so the same list can be answered to a model. What a
 * command does when it is not an operation — reload, change theme — is supplied by the shell.
 */
import type { Searchable } from './search';
import type { Lattice } from './lattice';
import { type Operation } from './operations';
import { PRESETS } from './presets';

export interface CommandContext {
  lattice: Lattice;
  /** The cell the person has selected, if any. Commands that need one say so. */
  selected: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /**
   * How many arrangements are on the shelf.
   *
   * Only so that flicking to the next one can hide itself when there is no next one. A command
   * that is visible and does nothing reads as broken, which is the whole reason `available`
   * exists -- and the count is the one thing about the shelf a command needs to know.
   */
  arrangements?: number;
  /** The card filling the surface, if one is. */
  /** The cards filling the surface, if any are. */
  staged?: readonly string[];
  /** The card the person last touched, which is what a command about "this card" means. */
  card?: string | null;
  /** Whether that card holds a region rather than atoms, which is the only kind that can break apart. */
  cardIsLayout?: boolean;
  /** The other cards sharing a page with it, which is the set "put these together" means. */
  siblings?: readonly string[];
}

/** Ids for the parts a command invents. Short, and unique enough for one surface. */
const fresh = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

export interface CommandEffect {
  /** Changes to apply, in order. */
  operations?: Operation[];
  /**
   * Something only the shell can do: 'undo' | 'redo' | 'reactor' | 'clear-surface' | 'legacy' |
   * 'forget' | 'next-arrangement' | 'previous-arrangement' | a preset id.
   */
  shell?: string;
  /** A whole arrangement to adopt. */
  lattice?: Lattice;
}

export interface Command extends Searchable {
  /** False hides it: a command that cannot run now is worse than absent, because it reads as broken. */
  /**
   * What this acts on, if it acts on one thing you can point at.
   *
   * Only the context menu reads it, and it is the reason that menu needs no list of its own: a
   * right-click has a subject, so the menu is the commands whose subject is what is under the
   * pointer. Core commands belong to the backdrop outside a card. Other global commands stay
   * in the palette.
   */
  subject?: 'core' | 'cell' | 'card';
  available(context: CommandContext): boolean;
  run(context: CommandContext): CommandEffect;
}

const needsCell = (context: CommandContext) => context.selected !== null;

/**
 * Commands contributed from outside this file, by source.
 *
 * The palette is where an action goes when the interface that used to hold it is gone. Lambda
 * draws no menu bar and no toolbar, so a plugin's actions -- which the legacy shell put in both
 * -- would otherwise have nowhere at all to appear, and a plugin contributing only actions would
 * be installed, running and completely unreachable.
 *
 * Keyed by source so re-adopting replaces rather than piles up, and so a plugin switched off
 * takes its commands with it. Same shape as the package and atom registries, for the same
 * reason: topology stays out of this repository.
 */
const adopted = new Map<string, readonly Command[]>();

export function adoptCommands(source: string, list: readonly Command[]): void {
  if (list.length === 0) adopted.delete(source);
  else adopted.set(source, list);
}

/**
 * Built fresh per call rather than held as a constant, so a command's availability is always
 * asked of the current arrangement instead of a remembered one.
 */
export function commands(): Command[] {
  const list: Command[] = [
    {
      id: 'lattice.split-across',
      subject: 'cell',
      title: 'Split across',
      description: 'Divide the selected region left and right.',
      category: 'Arrangement',
      keywords: ['split', 'vertical', 'pane', 'divide', 'column'],
      available: needsCell,
      run: ({ selected }) => ({ operations: [{ kind: 'split-cell', cell: selected!, direction: 'row' }] }),
    },
    {
      id: 'lattice.split-down',
      subject: 'cell',
      title: 'Split down',
      description: 'Divide the selected region top and bottom.',
      category: 'Arrangement',
      keywords: ['split', 'horizontal', 'pane', 'divide', 'row'],
      available: needsCell,
      run: ({ selected }) => ({ operations: [{ kind: 'split-cell', cell: selected!, direction: 'column' }] }),
    },
    {
      id: 'lattice.close-cell',
      subject: 'cell',
      title: 'Close this region',
      description: 'Remove the selected region and give its space to its neighbour.',
      category: 'Arrangement',
      keywords: ['close', 'collapse', 'remove', 'pane'],
      available: needsCell,
      run: ({ selected }) => ({ operations: [{ kind: 'collapse-cell', cell: selected! }] }),
    },
    {
      id: 'lattice.as-field',
      subject: 'cell',
      title: 'Make this region a field',
      description: 'Place things freely, where you drop them.',
      category: 'Arrangement',
      keywords: ['field', 'free', 'dashboard', 'float', 'scatter'],
      available: needsCell,
      run: ({ selected }) => ({ operations: [{ kind: 'convert-cell', cell: selected!, to: 'field' }] }),
    },
    {
      id: 'lattice.break-apart',
      subject: 'card',
      title: 'Break this card apart',
      description: 'Put the pieces on the page where they already are, and keep the card no longer.',
      category: 'Cards',
      keywords: ['break', 'apart', 'ungroup', 'split', 'scatter', 'unmerge', 'free', 'widgets'],
      /*
        Cards could be snapped together and never taken apart, which is half a gesture. Offered
        only for a card that holds a region, because that is the only kind with pieces to put
        back -- a card of atoms is `detach-atom`'s question.
      */
      available: (context) => !!context.card && context.cardIsLayout === true,
      run: ({ card }) => ({ operations: [{ kind: 'break-molecule', molecule: card! }] }),
    },
    {
      id: 'lattice.gather',
      subject: 'card',
      title: 'Put the cards on this page together',
      description: 'One card holding the lot, in the arrangement they are already in.',
      category: 'Cards',
      keywords: ['gather', 'together', 'group', 'merge', 'collect', 'assemble', 'combine'],
      /*
        The other half of breaking apart. The set is every card on the page rather than a
        selection, because there is no way to select several -- and because the page is the
        unit somebody taking a desk apart was working with in the first place.
      */
      available: (context) => (context.siblings?.length ?? 0) > 1,
      run: ({ siblings }) => ({ operations: [{ kind: 'gather-molecules', molecules: siblings! }] }),
    },
  ];

  for (const arrangement of ['stack', 'columns', 'grid', 'hex'] as const) {
    list.push({
      id: `lattice.tile-${arrangement}`,
      subject: 'cell' as const,
      title: {
        stack: 'Tile in a stack', columns: 'Tile in columns',
        grid: 'Tile in a grid', hex: 'Tile as a honeycomb',
      }[arrangement],
      description: 'Let the region arrange its own contents, reflowing as they are added.',
      category: 'Arrangement',
      keywords: ['tile', 'arrange', arrangement, arrangement === 'hex' ? 'honeycomb' : 'rule'],
      available: needsCell,
      run: ({ lattice, selected }) => {
        const cell = findKind(lattice, selected!);
        // Already a tile: change how it arranges. Anything else: convert, carrying its contents.
        return {
          operations: [cell === 'tile'
            ? { kind: 'set-arrangement', cell: selected!, arrangement }
            : { kind: 'convert-cell', cell: selected!, to: 'tile', arrangement }],
        };
      },
    });
  }

  list.push(
    {
      id: 'card.layout',
      subject: 'cell',
      title: 'Add a layout card',
      description: 'A card that holds a region of its own, so a dashboard can house other dashboards.',
      category: 'Cards',
      keywords: ['layout', 'card', 'nested', 'dashboard', 'split', 'group', 'container'],
      available: needsCell,
      run: ({ selected }) => {
        const card = fresh('card');
        return {
          operations: [{
            kind: 'place-molecule',
            cell: selected!,
            molecule: {
              id: card,
              title: 'Layout',
              atoms: [],
              // A split of two empty regions: something you can immediately drop into on both
              // sides, rather than an empty box that has to be configured before it does anything.
              layout: {
                kind: 'split', id: fresh('cell'), direction: 'row',
                children: [
                  { fraction: 0.5, cell: { kind: 'mount', id: fresh('cell'), molecule: null } },
                  { fraction: 0.5, cell: { kind: 'mount', id: fresh('cell'), molecule: null } },
                ],
              },
            },
          }],
        };
      },
    },
    {
      id: 'card.leave-full-screen',
      subject: 'card',
      title: 'Leave full screen',
      description: 'Put the card back where it was on the page.',
      category: 'Cards',
      keywords: ['full screen', 'leave', 'restore', 'escape', 'minimise'],
      available: ({ staged }) => !!staged?.length,
      run: () => ({ operations: [{ kind: 'unstage-molecule', molecule: null }] }),
    },
    {
      id: 'edit.undo',
      title: 'Undo',
      description: 'Step the arrangement back.',
      category: 'Edit',
      keywords: ['undo', 'back', 'revert'],
      available: ({ canUndo }) => canUndo,
      run: () => ({ shell: 'undo' }),
    },
    {
      id: 'edit.redo',
      title: 'Redo',
      description: 'Step the arrangement forward again.',
      category: 'Edit',
      keywords: ['redo', 'forward'],
      available: ({ canRedo }) => canRedo,
      run: () => ({ shell: 'redo' }),
    },
    {
      id: 'shell.clear-surface',
      /*
        The gesture a desktop needs and almost none have: somebody wants the surface itself, now,
        without losing an arrangement they spent time on. One command that toggles, rather than
        two -- the person is doing one thing, and a command that could only hide would be a trap.
      */
      title: 'Clear the surface',
      description: 'Hide every loose card, keeping the arrangement. Run it again to bring them back.',
      category: 'Lambda',
      keywords: ['clear', 'hide', 'show', 'desktop', 'tidy', 'minimise', 'minimize', 'reveal'],
      available: () => true,
      run: () => ({ shell: 'clear-surface' }),
    },
    {
      id: 'shell.reactor',
      title: 'Open the Reactor',
      description: 'Search every atom and drag one onto the surface.',
      category: 'Lambda',
      keywords: ['reactor', 'atoms', 'add', 'widget', 'palette', 'insert'],
      available: () => true,
      run: () => ({ shell: 'reactor' }),
    },
    {
      id: 'shell.views',
      title: 'Show every arrangement',
      description: 'The overview of what you have saved, to open, rename or search.',
      category: 'Arrangements',
      keywords: ['views', 'arrangements', 'overview', 'saved', 'dashboards', 'activities', 'switch'],
      available: () => true,
      run: () => ({ shell: 'views' }),
    },
    {
      id: 'shell.next-arrangement',
      title: 'Next arrangement',
      description: 'Flick to the one after this on the shelf, without opening the overview.',
      category: 'Arrangements',
      keywords: ['next', 'forward', 'switch', 'arrangement', 'album', 'workspace', 'cycle'],
      available: (context) => (context.arrangements ?? 0) > 1,
      run: () => ({ shell: 'next-arrangement' }),
    },
    {
      id: 'shell.previous-arrangement',
      title: 'Previous arrangement',
      description: 'Flick back to the one before this on the shelf.',
      category: 'Arrangements',
      keywords: ['previous', 'back', 'switch', 'arrangement', 'album', 'workspace', 'cycle'],
      available: (context) => (context.arrangements ?? 0) > 1,
      run: () => ({ shell: 'previous-arrangement' }),
    },
    {
      id: 'stage.split',
      title: 'Full screen split',
      description: 'Give every full-screen card an equal share of the surface.',
      category: 'Full screen',
      keywords: ['stage', 'split', 'side by side', 'two', 'compare', 'full screen'],
      available: ({ staged }) => (staged?.length ?? 0) > 1,
      run: () => ({ operations: [{ kind: 'set-stage-mode', mode: 'split' }] }),
    },
    {
      id: 'stage.pip',
      title: 'Picture in picture',
      description: 'One card has the surface; the rest are kept small in the corner.',
      category: 'Full screen',
      keywords: ['stage', 'pip', 'picture in picture', 'corner', 'watch', 'full screen'],
      available: ({ staged }) => (staged?.length ?? 0) > 1,
      run: () => ({ operations: [{ kind: 'set-stage-mode', mode: 'pip' }] }),
    },
    {
      id: 'stage.single',
      title: 'One thing full screen',
      description: 'Back to a single full-screen card.',
      category: 'Full screen',
      keywords: ['stage', 'single', 'one', 'full screen'],
      available: ({ staged }) => (staged?.length ?? 0) > 1,
      run: () => ({ operations: [{ kind: 'set-stage-mode', mode: 'single' }] }),
    },
    {
      id: 'shell.snap',
      title: 'Snap cards together, or stop',
      description: 'When snap is on, dragging a card beside another joins them into one.',
      category: 'Cards',
      keywords: ['snap', 'magnet', 'join', 'cluster', 'stick', 'align'],
      available: () => true,
      run: () => ({ shell: 'snap' }),
    },
    {
      id: 'shell.personalize',
      subject: 'core',
      title: 'Personalize',
      description: 'Change the Core theme, backdrop, and display effects.',
      category: 'Surface',
      keywords: ['appearance', 'theme', 'wallpaper', 'background', 'shader', 'motion'],
      available: () => true,
      run: () => ({ shell: 'personalize' }),
    },
    {
      id: 'shell.theme',
      title: 'Switch between light and dark',
      description: 'Lambda is a theme as much as a layout.',
      category: 'Lambda',
      keywords: ['theme', 'light', 'dark', 'appearance', 'contrast'],
      available: () => true,
      run: () => ({ shell: 'theme' }),
    },
    {
      id: 'shell.forget',
      title: 'Start this arrangement again',
      description: 'Forget what is stored and reload from the default.',
      category: 'Lambda',
      keywords: ['reset', 'forget', 'default', 'start again'],
      available: () => true,
      run: () => ({ shell: 'forget' }),
    },
    {
      id: 'shell.legacy',
      title: 'Return to the current interface',
      description: 'Hand the window back to the legacy shell. Lambda stays available in Settings.',
      category: 'Lambda',
      keywords: ['legacy', 'back', 'classic', 'old', 'leave', 'exit'],
      available: () => true,
      run: () => ({ shell: 'legacy' }),
    },
  );

  for (const preset of PRESETS) {
    list.push({
      id: `preset.${preset.id}`,
      title: `Load “${preset.name}”`,
      description: preset.description,
      category: 'Arrangement',
      keywords: ['preset', 'layout', 'load', preset.name.toLowerCase()],
      available: () => true,
      run: () => ({ lattice: preset.build() }),
    });
  }

  for (const contributed of adopted.values()) list.push(...contributed);

  return list;
}

/** The kind of a cell by id, so a tile command can tell converting from rearranging. */
function findKind(lattice: Lattice, id: string): string | null {
  const stack = [lattice.root];
  while (stack.length) {
    const cell = stack.pop()!;
    if (cell.id === id) return cell.kind;
    if (cell.kind === 'split') for (const child of cell.children) stack.push(child.cell);
  }
  return null;
}

/**
 * Lattices that ship.
 *
 * A preset is just a document, which is the point: the default arrangement is made of the same
 * operations a person or an agent would use to build it, and can be taken apart the same way.
 *
 * Plain data, so these can be read by anything that reads the format. Atom ids are referenced as
 * strings and are deliberately not imported from the registry — a preset naming an atom that a
 * switched-off plugin would have provided must still load, with that one cell saying so.
 */
import { type Lattice, LATTICE_VERSION } from './lattice';

export interface PresetSpec {
  id: string;
  name: string;
  description: string;
  build(): Lattice;
}

/**
 * The default: a page.
 *
 * One field, cards placed on it. This is the OneNote reading of the brief and it is the default
 * deliberately: the page is the surface, and a card exists where something was put, not because a
 * window was opened. Splitting is still here, but it is what happens when you dock a card against
 * an edge -- a second way to use the page, not the way the page starts.
 *
 * The brief asks for a chat composer, the conversation and the chat list. Those atoms are not
 * written yet, because the conversation is held by the legacy shell's own state, so the seats are
 * marked pending and say so. A default made of pretend chat would look finished and teach the
 * wrong thing about how far Hazmat has got.
 */
export function defaultLattice(): Lattice {
  const seat = (id: string, of: string, x: number, y: number, width: number, height: number, z: number) => ({
    molecule: {
      id: `p-${id}`,
      title: of,
      atoms: [{ id: `p-${id}-a`, atom: 'hazmat.pending', props: { of } }],
    },
    x, y, width, height, z,
  });

  return {
    version: LATTICE_VERSION,
    id: 'hazmat.page',
    name: 'Page',
    revision: 0,
    root: {
      kind: 'field',
      id: 'page',
      placements: [
        seat('chats', 'The chat list', 0.02, 0.04, 0.2, 0.9, 1),
        seat('conversation', 'The conversation', 0.24, 0.04, 0.5, 0.62, 2),
        seat('composer', 'The composer', 0.24, 0.7, 0.5, 0.24, 3),
        {
          molecule: {
            id: 'p-lattice',
            title: 'This arrangement',
            atoms: [{ id: 'p-lattice-a', atom: 'hazmat.lattice', props: {} }],
          },
          x: 0.76, y: 0.04, width: 0.22, height: 0.4, z: 4,
        },
      ],
    },
  };
}

/** An empty page, for starting from nothing. */
export function openFieldLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'hazmat.empty',
    name: 'Empty page',
    revision: 0,
    root: { kind: 'field', id: 'f-root', placements: [] },
  };
}

/** The IDE reading: panes all the way down, for someone who wants structure imposed first. */
export function panesLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'hazmat.panes',
    name: 'Panes',
    revision: 0,
    root: {
      kind: 'split', id: 'd-root', direction: 'row',
      children: [
        {
          fraction: 0.24,
          cell: { kind: 'tile', id: 'd-rail', arrangement: 'stack', contents: [] },
        },
        {
          fraction: 0.52,
          cell: {
            kind: 'split', id: 'd-centre', direction: 'column',
            children: [
              { fraction: 0.72, cell: { kind: 'mount', id: 'd-conversation', molecule: null } },
              { fraction: 0.28, cell: { kind: 'mount', id: 'd-composer', molecule: null } },
            ],
          },
        },
        {
          fraction: 0.24,
          cell: { kind: 'tile', id: 'd-side', arrangement: 'stack', contents: [] },
        },
      ],
    },
  };
}

/** A honeycomb, for watching a lot of small readings at once. */
export function honeycombLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'hazmat.honeycomb',
    name: 'Honeycomb',
    revision: 0,
    root: { kind: 'tile', id: 'h-root', arrangement: 'hex', contents: [] },
  };
}

export const PRESETS: PresetSpec[] = [
  {
    id: 'hazmat.page',
    name: 'Page',
    description: 'One page. Cards where you put them. The default.',
    build: defaultLattice,
  },
  {
    id: 'hazmat.empty',
    name: 'Empty page',
    description: 'The same, with nothing on it yet.',
    build: openFieldLattice,
  },
  {
    id: 'hazmat.panes',
    name: 'Panes',
    description: 'Structure first: a rail, a middle split in two, and a second rail.',
    build: panesLattice,
  },
  {
    id: 'hazmat.honeycomb',
    name: 'Honeycomb',
    description: 'One tiled region that reflows as you add to it.',
    build: honeycombLattice,
  },
];

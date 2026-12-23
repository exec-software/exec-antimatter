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
 * The default: a page, with the time in the middle of it.
 *
 * On Anomalous this is the desktop, so it starts the way a desktop starts -- quiet, with the one
 * reading you always want, and room. No labelled seats marking where things will go one day: an
 * empty page that says it is empty is worse than an empty page, and the Reactor is how you fill
 * it. What goes here is whatever you put here.
 */
export function defaultLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'hazmat.page',
    name: 'Desktop',
    revision: 0,
    root: {
      kind: 'field',
      id: 'page',
      placements: [
        {
          molecule: {
            id: 'p-clock',
            title: 'Clock',
            atoms: [{ id: 'p-clock-a', atom: 'hazmat.clock', props: {} }],
          },
          x: 0.35, y: 0.4, width: 0.3, height: 0.16, z: 1,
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
    name: 'Desktop',
    description: 'A quiet page with the time in the middle. The default.',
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

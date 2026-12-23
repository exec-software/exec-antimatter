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
 * The default: a blank page.
 *
 * Nothing on it. Not a tidied-away default arrangement, not a welcome card -- blank, the way a new
 * document is blank, because what belongs here is whatever you put here and anything shipped in
 * this spot is a guess about someone else's work. The Reactor is one key away and the page fills
 * in seconds.
 *
 * On Anomalous this is the desktop. A desktop that arrives already arranged by its author is the
 * thing this whole design is a reaction against.
 */
export function defaultLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'lambda.page',
    name: 'Desktop',
    revision: 0,
    root: { kind: 'field', id: 'page', placements: [] },
  };
}

/**
 * Antimatter, arranged.
 *
 * Scope: application. The one preset that is about a particular program rather than about shapes,
 * and the courtesy LAM-0004 describes: the people who wrote the application know what it looks
 * like on day one better than somebody opening it for the first time does, so they may ship an
 * arrangement. They may not impose one. Choosing this restores a layout; it launches nothing,
 * because there is nothing to launch.
 *
 * It is deliberately the familiar reading -- conversations on the left, transcript above its
 * composer -- and that is the argument rather than a failure of nerve. Somebody arriving from the
 * current interface should find their application, intact, and only then discover that the rail
 * is a card they can move, the transcript is a card they can put on the other screen, and the
 * composer is a card that can sit on a page with no transcript at all.
 */
export function antimatterLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'lambda.antimatter',
    name: 'Antimatter',
    revision: 0,
    root: {
      kind: 'split', id: 'a-root', direction: 'row',
      children: [
        {
          fraction: 0.2,
          cell: {
            kind: 'mount', id: 'a-rail',
            molecule: {
              id: 'm-conversations',
              title: 'Conversations',
              atoms: [{ id: 'a-conversations', atom: 'lambda.chat.conversations', props: {} }],
            },
          },
        },
        {
          fraction: 0.8,
          cell: {
            kind: 'split', id: 'a-centre', direction: 'column',
            children: [
              {
                fraction: 0.76,
                cell: {
                  kind: 'mount', id: 'a-transcript',
                  molecule: {
                    id: 'm-transcript',
                    title: 'Transcript',
                    atoms: [{ id: 'a-transcript-atom', atom: 'lambda.chat.transcript', props: {} }],
                  },
                },
              },
              {
                fraction: 0.24,
                cell: {
                  kind: 'mount', id: 'a-composer',
                  molecule: {
                    id: 'm-composer',
                    title: 'Composer',
                    atoms: [{ id: 'a-composer-atom', atom: 'lambda.chat.composer', props: {} }],
                  },
                },
              },
            ],
          },
        },
      ],
    },
  };
}

/** An empty page, for starting from nothing. */
export function openFieldLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'lambda.empty',
    name: 'Empty page',
    revision: 0,
    root: { kind: 'field', id: 'f-root', placements: [] },
  };
}

/** The IDE reading: panes all the way down, for someone who wants structure imposed first. */
export function panesLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'lambda.panes',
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
    id: 'lambda.honeycomb',
    name: 'Honeycomb',
    revision: 0,
    root: { kind: 'tile', id: 'h-root', arrangement: 'hex', contents: [] },
  };
}

export const PRESETS: PresetSpec[] = [
  {
    id: 'lambda.antimatter',
    name: 'Antimatter',
    description: 'The application as it is: conversations, the transcript, and the composer.',
    build: antimatterLattice,
  },
  {
    id: 'lambda.page',
    name: 'Desktop',
    description: 'A blank page. Everything starts here.',
    build: defaultLattice,
  },
  {
    id: 'lambda.empty',
    name: 'Empty page',
    description: 'The same, with nothing on it yet.',
    build: openFieldLattice,
  },
  {
    id: 'lambda.panes',
    name: 'Panes',
    description: 'Structure first: a rail, a middle split in two, and a second rail.',
    build: panesLattice,
  },
  {
    id: 'lambda.honeycomb',
    name: 'Honeycomb',
    description: 'One tiled region that reflows as you add to it.',
    build: honeycombLattice,
  },
];

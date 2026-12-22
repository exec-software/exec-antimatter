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
 * The default: a working surface rather than a demonstration.
 *
 * The brief asks for a chat composer, the conversation and the chat list. Those atoms are not
 * written yet — the conversation is held by the legacy shell's own state — so this preset places
 * the parts that do exist today and marks the chat seats with a placeholder that says what belongs
 * there. A default made of pretend chat would be worse: it would look finished and teach the
 * wrong thing about what Hazmat can currently do.
 */
export function defaultLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'hazmat.default',
    name: 'Antimatter',
    revision: 0,
    root: {
      kind: 'split',
      id: 'd-root',
      direction: 'row',
      children: [
        {
          fraction: 0.22,
          cell: {
            kind: 'tile', id: 'd-rail', arrangement: 'stack',
            contents: [{
              id: 'd-chats',
              title: 'Chats',
              atoms: [{ id: 'd-chats-a', atom: 'hazmat.pending', props: { of: 'The chat list' } }],
            }],
          },
        },
        {
          fraction: 0.56,
          cell: {
            kind: 'split', id: 'd-centre', direction: 'column',
            children: [
              {
                fraction: 0.72,
                cell: {
                  kind: 'mount', id: 'd-conversation',
                  molecule: {
                    id: 'd-conversation-m',
                    title: 'Conversation',
                    atoms: [{ id: 'd-conversation-a', atom: 'hazmat.pending', props: { of: 'The conversation' } }],
                  },
                },
              },
              {
                fraction: 0.28,
                cell: {
                  kind: 'mount', id: 'd-composer',
                  molecule: {
                    id: 'd-composer-m',
                    title: 'Composer',
                    atoms: [{ id: 'd-composer-a', atom: 'hazmat.pending', props: { of: 'The composer' } }],
                  },
                },
              },
            ],
          },
        },
        {
          fraction: 0.22,
          cell: {
            kind: 'tile', id: 'd-side', arrangement: 'stack',
            contents: [{
              id: 'd-lattice-m',
              title: 'This arrangement',
              atoms: [{ id: 'd-lattice-a', atom: 'hazmat.lattice', props: {} }],
            }],
          },
        },
      ],
    },
  };
}

/** A field, for someone who wants to start from Dashboard rather than from panes. */
export function openFieldLattice(): Lattice {
  return {
    version: LATTICE_VERSION,
    id: 'hazmat.field',
    name: 'Open field',
    revision: 0,
    root: { kind: 'field', id: 'f-root', placements: [] },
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
    id: 'hazmat.default',
    name: 'Antimatter',
    description: 'Chat seats down the middle, the chat list to the left, this arrangement to the right.',
    build: defaultLattice,
  },
  {
    id: 'hazmat.field',
    name: 'Open field',
    description: 'One empty field. Put things where you want them.',
    build: openFieldLattice,
  },
  {
    id: 'hazmat.honeycomb',
    name: 'Honeycomb',
    description: 'One tiled region that reflows as you add to it.',
    build: honeycombLattice,
  },
];

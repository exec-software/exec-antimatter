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
 *
 * Distinct from `shippedLattice`, and the distinction is the point: this is what the *surface*
 * defaults to, with nothing installed. What you actually see on opening Antimatter is what
 * Antimatter ships, which is a different question with a different answer.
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
 * What this installation ships with: the pieces, loose.
 *
 * A package ships pieces and prewired arrangements -- the bricks and the instructions on the box.
 * This used to be Antimatter's instructions: build the flower, and here is the flower built. It
 * is now the bricks, laid out.
 *
 * The reasoning before was that somebody who installed a chat application opens it and finds a
 * chat application, which sounded like the only decent thing to do. It was wrong, and wrong in a
 * way that was invisible from inside: everyone who opened this got one molecule, full screen,
 * and every other control in the system was operating on a page they could not see past. Wiring
 * drew its bonds underneath it. Splitting divided a region underneath it. None of it had broken;
 * all of it was behind the flower.
 *
 * So the pieces arrive as pieces -- separate cards, the way an image editor opens as a canvas, a
 * toolbox and a layers palette rather than as one window. The assembled application is still
 * shipped, and it is what "Antimatter" means when you choose it by name in the Reactor, tagged
 * as what it is: the developers' arrangement, one of several.
 *
 * It is not the surface's default, which is blank. It is this package's answer to "what should be
 * on screen when I open you", and another package installed on the same desktop would answer
 * differently. Keeping those two questions apart is what makes the desktop a substrate rather
 * than Antimatter's window.
 */
export function shippedLattice(): Lattice {
  return deskLattice();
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
    /*
      The free desktop is the root. Everything else is on it.

      This is the whole shape of the thing, and it used to be upside down: the application was
      the page and the desktop was one of four things the page could be. Now the surface is a
      desktop, Antimatter is a card on it, and the application you see on opening is that card
      full screen.

      Which means the familiar view is not a special case in the code. It is `stage`, pointing at
      one card -- the same mechanism that makes any card full screen. Leaving full screen does not
      take the application apart, because it was never assembled: the rail, the transcript and the
      composer are inside that one card either way, and the card simply stops filling the surface.

      That is what makes the rest possible. A card can be dragged out, wired to something, put
      beside a clock. None of it is a mode. See LAM-0009.
    */
    root: {
      kind: 'field',
      id: 'a-desktop',
      placements: [
        {
          z: 1,
          /*
            Where it sits when it is not full screen.

            Inset rather than filling the desktop, so leaving full screen reads as "this is a
            card" and not as a window that failed to close -- but not so inset that the card
            stops working. The first try gave the conversations rail 149 pixels against a
            declared minimum of 150, and it correctly drew its own name instead of a list.
            Technically right, useless in practice: a card you dragged out of full screen should
            be a thing you can use, not a thing you must immediately resize.
          */
          x: 0.05, y: 0.07, width: 0.76, height: 0.82,
          molecule: {
            id: 'm-antimatter',
            title: 'Antimatter',
            /*
              A layout card: it holds a region instead of atoms. The atoms are inside the region,
              which is exactly why they go with it -- full screen, dragged across the desktop, or
              rolled up to its title, the three pieces travel together because they are one card.
            */
            layout: {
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
          },
        },
      ],
    },
    /*
      Full screen on opening, so somebody who installed a chat application gets a chat
      application. The desktop is underneath the whole time, one Escape away -- discovered rather
      than configured, which is the only way a default can be both honest and quiet.
    */
    stage: { molecules: ['m-antimatter'], mode: 'single' },
  };
}

/**
 * The free desktop reading: the same application, taken apart.
 *
 * The point of the whole design, as something you can open rather than something written down.
 * Antimatter's three pieces are three cards here, not one. The conversations rail can go
 * anywhere. The transcript can be made twice the size of everything else. The composer can sit
 * at the bottom of the screen like a chat bar, or beside the rail, or nowhere -- and a clock and
 * the command palette sit on the same desktop as equals, because at this level they are.
 *
 * Nothing here is a different *kind* of thing from the shipped arrangement. It is the same
 * pieces with different placements, which is the claim LAM-0009 makes and this is the proof of
 * it: if taking the application apart needed new code, the pieces were never really pieces.
 *
 * Sizes are checked against each atom's declared minimum at a 1200-pixel-wide window, the
 * smallest the surface is expected to run at, because a shipped arrangement that opens cramped
 * teaches the wrong lesson about what the desktop can do.
 */
export function deskLattice(): Lattice {
  const card = (
    id: string, title: string, atom: string,
    x: number, y: number, width: number, height: number, z: number,
  ) => ({
    x, y, width, height, z,
    molecule: { id, title, atoms: [{ id: `${id}-a`, atom, props: {} }] },
  });

  return {
    version: LATTICE_VERSION,
    id: 'lambda.desk',
    name: 'Desk',
    revision: 0,
    root: {
      kind: 'field',
      id: 'desk',
      placements: [
        // The bar, placed rather than assumed. With one here the chrome bar stands down, so the
        // desktop has exactly one and it is the one on the desktop.
        card('d-bar', 'Bar', 'lambda.bar', 0.02, 0.02, 0.54, 0.05, 1),
        card('d-conversations', 'Conversations', 'lambda.chat.conversations', 0.02, 0.09, 0.21, 0.72, 2),
        card('d-transcript', 'Transcript', 'lambda.chat.transcript', 0.25, 0.09, 0.44, 0.58, 3),
        card('d-composer', 'Composer', 'lambda.chat.composer', 0.25, 0.69, 0.44, 0.19, 4),
        card('d-clock', 'Clock', 'lambda.clock', 0.71, 0.09, 0.16, 0.11, 5),
        card('d-commands', 'Commands', 'lambda.palette', 0.71, 0.22, 0.27, 0.5, 6),
      ],
    },
    /*
      Shipped wired, which is the point of shipping it at all.
      
      Loose cards with no bonds would not be a chat application, it would be three cards that
      happen to be near each other -- and somebody switching to the wiring layer to find out how
      this works would find an empty page and conclude the layer was broken. What holds the
      pieces together is visible, and it is the first thing a person sees when they ask.
      
      These are the two connections that make a conversation: what you picked goes to the
      transcript, and what the transcript answers goes to the composer. They are exactly the
      relationships the assembled card expresses by nesting, said out loud instead.
      
      Endpoints name atom *instances*, not atom types. Two clocks on a page are two sources.
    */
    bonds: [
      { id: 'd-b1', from: { atom: 'd-conversations-a', port: 'chosen' },
        to: { atom: 'd-transcript-a', port: 'conversation' } },
      { id: 'd-b2', from: { atom: 'd-transcript-a', port: 'reply' },
        to: { atom: 'd-composer-a', port: 'prefill' } },
    ],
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

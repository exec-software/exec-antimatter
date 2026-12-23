/**
 * The packages this surface ships with.
 *
 * Scope: desktop. There is exactly one today -- Antimatter -- and declaring it this way is the
 * point rather than ceremony. If the host application cannot describe itself in the same terms
 * a third-party package would use, then the package model is a story told about other people's
 * software, and the first real package will discover every gap at once.
 *
 * Writing it out also forces the questions a package author has to answer: what are the pieces,
 * what does each one do in a sentence, what can be wired where, and which arrangement do you get
 * if you just drag the thing on.
 */
import { install } from '../core/packages';
import { antimatterLattice, defaultLattice, deskLattice, panesLattice } from '../core/presets';

export function installShipped(): void {
  /*
    The surface itself is a package.

    It was not, and the launcher said so: the bar, the palette and the launcher turned up under
    "loose pieces -- registered by something that has not described itself". Which was true. The
    surface shipped pieces and never declared them, so the one screen whose whole job is
    answering "what is installed here" could not name its own.

    It also puts the two kinds of piece in the right places. A clock, a note and the transport
    pair are not chat; they are things any desktop has, and they sat under Antimatter only
    because Antimatter was the only package there was. Antimatter keeps what is actually its
    own: the conversations, the transcript, the composer.
  */
  install({
    id: 'lambda',
    title: 'Lambda',
    by: 'Antimatter',
    version: '1',
    says: 'The surface itself: the desktop, its controls, and the pieces any arrangement can use.',
    blocks: [
      {
        id: 'bar',
        atom: 'lambda.bar',
        title: 'Bar',
        does: 'Undo, regions, layers, and the way into everything else. Place one and the chrome bar stands down.',
      },
      {
        id: 'commands',
        atom: 'lambda.palette',
        title: 'Commands',
        does: 'Everything you can do here, searchable, kept open rather than summoned.',
      },
      {
        id: 'settings',
        atom: 'lambda.settings',
        title: 'Settings',
        does: 'Background, theme, keys and behaviour, beside what they change rather than over it.',
      },
      {
        id: 'arrangements',
        atom: 'lambda.views',
        title: 'Arrangements',
        does: 'Every arrangement you have saved, on a shelf rather than in an album.',
      },
      {
        id: 'installed',
        atom: 'lambda.launcher',
        title: 'Installed',
        does: 'This screen, as a card: every package, its arrangements and its pieces.',
      },
      {
        id: 'clock',
        atom: 'lambda.clock',
        title: 'Clock',
        does: 'The time, in any zone, published every second.',
        gives: ['instant'],
      },
      {
        id: 'note',
        atom: 'lambda.note',
        title: 'Note',
        does: 'Text you type, or text fed to it by something else.',
        takes: ['text', 'instant'],
        gives: ['text'],
      },
      {
        id: 'send',
        atom: 'lambda.send',
        title: 'Send',
        does: 'Carries a value to another desktop, by name. Wire anything into it.',
        takes: ['text', 'number', 'instant', 'conversation'],
      },
      {
        id: 'receive',
        atom: 'lambda.receive',
        title: 'Receive',
        does: 'Gives whatever arrives on that name, so one desktop can report on another.',
        gives: ['text', 'number', 'instant', 'conversation'],
      },
      {
        id: 'arrangement',
        atom: 'lambda.lattice',
        title: 'This arrangement',
        does: 'How many atoms and cells are on this lattice, live.',
      },
      {
        id: 'identity',
        atom: 'lambda.identity',
        title: 'Who this is',
        does: 'The person this surface belongs to.',
      },
      {
        id: 'pending',
        atom: 'lambda.pending',
        title: 'Pending',
        does: 'Marks a seat for something that has not been built yet.',
      },
    ],
    views: [
      {
        id: 'lambda.desktop',
        title: 'A blank desktop',
        says: 'Nothing on it. The surface as it is before anything is arranged.',
        build: defaultLattice,
      },
    ],
  });

  install({
    id: 'antimatter',
    title: 'Antimatter',
    by: 'Antimatter',
    version: '1',
    says: 'Chat with models, with the conversations, transcript and composer as separate pieces.',
    blocks: [
      {
        id: 'conversations',
        atom: 'lambda.chat.conversations',
        title: 'Conversations',
        does: 'Every conversation, and which one is being shown.',
        gives: ['conversation'],
      },
      {
        id: 'transcript',
        atom: 'lambda.chat.transcript',
        title: 'Transcript',
        does: 'The conversation itself. Takes which one to show; gives each reply as it arrives.',
        takes: ['conversation'],
        gives: ['text'],
      },
      {
        id: 'composer',
        atom: 'lambda.chat.composer',
        title: 'Composer',
        does: 'Writing and sending. Takes a prefill; gives what was sent.',
        takes: ['text'],
        gives: ['text'],
      },
      {
        id: 'plugin-strip',
        atom: 'antimatter.plugin-strip',
        title: 'Plugin strip',
        does: 'What plugins add to a toolbar, for the ones that draw their own.',
      },
      {
        id: 'tree',
        atom: 'antimatter.conversation-tree',
        title: 'Conversations and projects',
        does: "The application's own filing, for when the light list is not enough.",
      },
      {
        id: 'status',
        atom: 'lambda.chat.status',
        title: 'Turn readout',
        does: 'Speed, context and failures for the turn in flight.',
      },
      {
        id: 'matrix',
        atom: 'lambda.matrix',
        title: 'Matrix program',
        does: 'Compiles and runs a Matrix program, and gives back what it returned.',
        takes: ['text', 'number'],
        gives: ['number', 'text'],
      },
      {
        id: 'doom',
        atom: 'lambda.doom',
        title: 'Doom',
        does: 'A game, running in a card, as proof that a card can hold anything.',
      },
    ],
    views: [
      {
        id: 'antimatter.desk',
        title: 'Desk',
        says: 'The pieces, loose on the page: the rail, the transcript and the composer, each its own card.',
        tags: ['the pieces'],
        build: deskLattice,
        /*
          The default, and the argument of LAM-0004 and LAM-0011 taken seriously rather than
          written down and quietly not done.

          It used to be the assembled application, on the reasoning that the first experience
          has to be the working thing or nobody takes the pieces apart later. That reasoning was
          sound about the gesture and wrong about the default: a kit whose default is the
          glued-together model is not a kit, whatever the manifest says, and everyone who opened
          this saw an application and had no reason to think it was anything else.

          The working thing is still one gesture away -- it is the next entry down, and it is
          what "Antimatter" means when you ask for it by name. What changed is which of the two
          you have to ask for.
        */
        default: true,
      },
      {
        id: 'antimatter.chat',
        title: 'Antimatter',
        says: 'The same pieces assembled: conversations, the transcript and the composer, as one card.',
        tags: ['as an application'],
        build: antimatterLattice,
      },
      {
        id: 'antimatter.panes',
        title: 'Panes',
        tags: ['structure'],
        says: 'Structure first: a rail, a middle split in two, and a second rail.',
        build: panesLattice,
      },
    ],
  });
}

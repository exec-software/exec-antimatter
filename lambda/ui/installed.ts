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
import { antimatterLattice, defaultLattice, panesLattice } from '../core/presets';

export function installShipped(): void {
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
        id: 'matrix',
        atom: 'lambda.matrix',
        title: 'Matrix program',
        does: 'Compiles and runs a Matrix program, and gives back what it returned.',
        takes: ['text', 'number'],
        gives: ['number', 'text'],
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
        id: 'doom',
        atom: 'lambda.doom',
        title: 'Doom',
        does: 'A game, running in a card, as proof that a card can hold anything.',
      },
    ],
    views: [
      {
        id: 'antimatter.chat',
        title: 'Antimatter',
        says: 'The application as it is: conversations, the transcript and the composer.',
        build: antimatterLattice,
        /*
          What you get by dragging the package itself on. This is the "if I build what the box
          says, I get the flower" case, and it has to be one gesture or nobody will take the
          pieces apart later -- the first experience has to be the working thing.
        */
        default: true,
      },
      {
        id: 'antimatter.desk',
        title: 'Desk',
        says: 'A blank page. Everything starts here.',
        build: defaultLattice,
      },
      {
        id: 'antimatter.panes',
        title: 'Panes',
        says: 'Structure first: a rail, a middle split in two, and a second rail.',
        build: panesLattice,
      },
    ],
  });
}

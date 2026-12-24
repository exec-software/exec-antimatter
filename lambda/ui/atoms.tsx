/**
 * What Lambda registers at start, and nothing else.
 *
 * Registration only: this module declares no components, on purpose. A module that mixes the two
 * cannot be hot replaced (LAM-0006), and this is the module every atom in the surface passes
 * through, so it is the last one that should need a reload to change.
 *
 * Deliberately few atoms. Most of the catalogue arrives by adapting the existing plugin panels,
 * and the ones here exist to make the contract real rather than to fill a shelf: one that reads
 * its own document, one that holds text, one that is a placeholder and says so, and one that
 * exists to show what a reading should look like under LAM-0002.
 */
import { DoomCard } from './atoms/doom';
import { Composer, Conversations, Status, Transcript, Tree } from './atoms/chat';
import { PluginStrip } from './atoms/plugins';
import { Receive, Send } from './atoms/transport';
import { MatrixCard } from './atoms/matrix';
import { Bar } from './Bar';
import { Notifications } from './Notifications';
import { LauncherCard, PaletteCard, SettingsCard, ViewsCard } from './cards';
import { Clock, LatticeReadout, Note, Pending } from './atoms/native';
import { DEFAULT_IDENTITY, Identity } from './Identity';
import { acceptAtomSwap } from './hot';
import { registerAtom } from './registry';

export function registerNativeAtoms(): void {
  registerDoomAtom();
  registerChatAtoms();
  registerAtom({
    id: 'lambda.pending',
    title: 'Pending',
    description: 'Marks a seat for something that has not become an atom yet.',
    keywords: ['placeholder', 'seat', 'todo'],
    category: 'Lambda',
    origin: 'native',
    accepts: { of: { type: 'string', description: 'What belongs here', default: 'This' } },
    size: { width: 0.3, height: 0.2 },
    repeatable: true,
  }, ({ props }) => <Pending props={props} />);

  registerAtom({
    id: 'lambda.lattice',
    title: 'This arrangement',
    description: 'How many atoms and cells are on this lattice, and what can be undone.',
    keywords: ['lattice', 'layout', 'debug', 'arrangement'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.2, height: 0.25, minPixels: { width: 120, height: 110 } },
    repeatable: false,
  }, () => <LatticeReadout />);

  registerAtom({
    id: 'lambda.note',
    ports: [
      { id: 'text', title: 'Text', direction: 'in', carries: ['text', 'instant'], multiple: true },
      { id: 'written', title: 'Written', direction: 'out', carries: ['text'] },
    ],
    title: 'Note',
    description: 'Text that stays where you put it.',
    keywords: ['note', 'text', 'scratch', 'memo'],
    category: 'Lambda',
    origin: 'native',
    accepts: { text: { type: 'string', description: 'The note', default: '' } },
    size: { width: 0.22, height: 0.18 },
    repeatable: true,
  }, ({ instance, props }) => <Note instance={instance} props={props} />);

  registerAtom({
    id: 'lambda.identity',
    title: 'Who this is',
    description: 'The person this surface belongs to.',
    keywords: ['user', 'profile', 'avatar', 'identity', 'account', 'who'],
    category: 'Lambda',
    origin: 'native',
    accepts: { name: { type: 'string', description: 'The name to show', default: DEFAULT_IDENTITY } },
    size: { width: 0.12, height: 0.14, minPixels: { width: 90, height: 90 } },
    repeatable: false,
  }, ({ props }) => (
    <div className="flex h-full items-center justify-center">
      <Identity name={typeof props.name === 'string' && props.name ? props.name : DEFAULT_IDENTITY} />
    </div>
  ));

  registerAtom({
    /*
      Settings, beside what it changes.

      Almost every setting here is judged by looking at the surface while you change it. As an
      overlay you change a thing, close, look, and go back.
    */
    id: 'lambda.settings',
    title: 'Settings',
    description: 'Background, theme, keys, and how this surface behaves.',
    keywords: ['settings', 'preferences', 'options', 'theme', 'keys', 'configure'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.3, height: 0.7, minPixels: { width: 300, height: 240 } },
    repeatable: false,
  }, () => <SettingsCard />);

  registerAtom({
    /*
      The arrangements, on a shelf rather than in an album.

      Switching from a card does not dismiss it, which is what makes comparing two arrangements
      possible: back and forth, rather than committing to one and summoning the list again.
    */
    id: 'lambda.views',
    title: 'Arrangements',
    description: 'Every arrangement you have saved, to open, rename or search.',
    keywords: ['arrangements', 'views', 'saved', 'dashboards', 'layouts', 'switch'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.28, height: 0.5, minPixels: { width: 260, height: 180 } },
    repeatable: false,
  }, () => <ViewsCard />);

  registerAtom({
    /*
      The notification section.

      A place for attention to persist. The corner is for interrupting and the cards are for
      saying which work a thing is about; neither survives being dismissed, and dismissing at
      speed is what people actually do. This is where you look afterwards.
    */
    id: 'lambda.notifications',
    title: 'Notifications',
    description: 'Everything that has asked for your attention, standing and earlier.',
    keywords: ['notifications', 'notices', 'alerts', 'attention', 'warnings', 'history', 'bell'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.26, height: 0.46, minPixels: { width: 240, height: 160 } },
    repeatable: false,
  }, () => <Notifications />);

  registerAtom({
    /*
      The launcher, kept open.

      Everything installed, searchable, beside the desktop rather than over it -- which is what
      building an arrangement actually looks like: place, look, place again.
    */
    id: 'lambda.launcher',
    title: 'Installed',
    description: 'Every package, its arrangements and its pieces, searchable.',
    keywords: ['launcher', 'installed', 'packages', 'pieces', 'blocks', 'catalogue', 'library'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.3, height: 0.6, minPixels: { width: 260, height: 200 } },
    repeatable: false,
  }, () => <LauncherCard />);

  registerAtom({
    /*
      The palette, pinned.

      As an overlay it is summoned, used once and dismissed, which is right for "what was that
      called" and wrong for working from it. As a card it stays open and clears itself after
      each command, ready for the next.
    */
    id: 'lambda.palette',
    title: 'Commands',
    description: 'Everything you can do here, searchable, kept open.',
    keywords: ['palette', 'commands', 'search', 'do', 'run', 'actions'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.26, height: 0.5, minPixels: { width: 240, height: 180 } },
    repeatable: false,
  }, () => <PaletteCard />);

  registerAtom({
    /*
      The bar, as a card.

      The point of the whole design, made concrete: the menu bar is not chrome that happens to
      exist, it is a piece, and a piece can be placed. Put one on the desktop and the chrome bar
      stands down, so there is one bar and you chose where it is.

      Not repeatable. Two bars would both work -- they read the same shell -- and a person with
      two would have no way to tell which one they were looking at, nor any reason to want it.
    */
    id: 'lambda.bar',
    title: 'Bar',
    description: 'Undo, regions, layers, and the way into everything else.',
    keywords: ['bar', 'menu', 'toolbar', 'chrome', 'strip', 'controls'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.5, height: 0.05, minPixels: { width: 320, height: 28 } },
    repeatable: false,
  }, () => <Bar />);

  registerAtom({
    id: 'lambda.clock',
    /*
      The clock is the obvious first source: it produces something, continuously, that other
      things can be hung off. A cron dashboard starts here -- a timer feeding a job, a job
      feeding a log -- and it is worth the surface shipping with at least one of each so that
      the wiring layer is not an empty room on first open.
    */
    ports: [{ id: 'time', title: 'Time', direction: 'out', carries: ['instant'] }],
    title: 'Clock',
    description: 'The time, here or anywhere.',
    keywords: ['clock', 'time', 'zone', 'utc'],
    category: 'Lambda',
    origin: 'native',
    /*
      Three properties, of three types, because until the properties pane existed a schema with
      anything but a string in it would have been a declaration nobody could reach. A clock that
      can only be 24-hour and can only show seconds is not a clock somebody chose; it is the one
      that happened to be written.
    */
    accepts: {
      zone: { type: 'string', description: 'An IANA time zone, or blank for this machine' },
      hours: {
        type: 'enum', description: 'How the hour is counted', values: ['24', '12'], default: '24',
      },
      seconds: { type: 'boolean', description: 'Show seconds', default: true },
    },
    size: { width: 0.18, height: 0.16, minPixels: { width: 130, height: 70 } },
    repeatable: true,
  }, ({ instance, props }) => <Clock instance={instance} props={props} />);
}

export function registerChatAtoms(): void {
  registerAtom({
    id: 'lambda.chat.transcript',
    /*
      Chat's own pieces have ports for the reason the whole package model exists: somebody who
      wants only one output of an application should be able to take that output without taking
      the application. Wanting the replies to feed a log, without wanting the chat window, is
      exactly the case -- and today that is a feature request to whoever wrote the chat, which is
      the state of affairs this is built against.
    */
    ports: [
      { id: 'conversation', title: 'Showing', direction: 'in', carries: ['conversation'] },
      { id: 'reply', title: 'Reply', direction: 'out', carries: ['text'] },
    ],
    title: 'Transcript',
    description: 'The conversation, as it happens.',
    category: 'Chat',
    accepts: {},
    repeatable: false,
    size: { width: 0.5, height: 0.62, minPixels: { width: 320, height: 200 } },
    origin: 'native',
    keywords: ['chat', 'conversation', 'messages', 'transcript', 'history'],
  }, ({ instance }) => <Transcript instance={instance} />);

  registerAtom({
    id: 'antimatter.plugin-strip',
    title: 'Plugin strip',
    description: 'What plugins add to one of the application\u2019s toolbars, as a card.',
    category: 'Antimatter',
    accepts: {
      where: {
        type: 'enum',
        description: 'Which strip to collect',
        values: ['workspace', 'chat', 'developer'],
        default: 'workspace',
      },
    },
    repeatable: true,
    size: { width: 0.3, height: 0.1, minPixels: { width: 200, height: 56 } },
    origin: 'adapted',
    keywords: ['plugin', 'toolbar', 'strip', 'extension', 'contribution'],
  }, ({ props }) => <PluginStrip props={props} />);

  registerAtom({
    id: 'antimatter.conversation-tree',
    title: 'Conversations and projects',
    description: "The application's own filing: projects, pinned, imported, and dragging between them.",
    category: 'Antimatter',
    accepts: {},
    repeatable: false,
    size: { width: 0.22, height: 0.8, minPixels: { width: 220, height: 280 } },
    origin: 'adapted',
    keywords: ['projects', 'folders', 'filing', 'sidebar', 'conversations', 'pinned', 'imported'],
  }, () => <Tree />);

  registerAtom({
    id: 'lambda.chat.status',
    title: 'Turn readout',
    description: 'What the application is saying about the current turn: speed, context, failures.',
    category: 'Chat',
    accepts: {},
    repeatable: false,
    size: { width: 0.4, height: 0.12, minPixels: { width: 300, height: 60 } },
    origin: 'native',
    keywords: ['status', 'turn', 'tokens', 'speed', 'context', 'error', 'telemetry'],
  }, () => <Status />);

  registerAtom({
    id: 'lambda.chat.composer',
    ports: [
      { id: 'prefill', title: 'Prefill', direction: 'in', carries: ['text'] },
      { id: 'sent', title: 'Sent', direction: 'out', carries: ['text'] },
    ],
    title: 'Composer',
    description: 'Where a message is written and sent.',
    category: 'Chat',
    accepts: {},
    repeatable: false,
    size: { width: 0.5, height: 0.2, minPixels: { width: 320, height: 90 } },
    origin: 'native',
    keywords: ['compose', 'write', 'send', 'prompt', 'ask', 'message'],
  }, () => <Composer />);

  registerAtom({
    id: 'lambda.chat.conversations',
    ports: [
      { id: 'chosen', title: 'Chosen', direction: 'out', carries: ['conversation'] },
    ],
    title: 'Conversations',
    description: 'Every conversation, and which one is open.',
    category: 'Chat',
    accepts: {},
    repeatable: false,
    size: { width: 0.2, height: 0.82, minPixels: { width: 150, height: 160 } },
    origin: 'native',
    keywords: ['conversations', 'chats', 'threads', 'history', 'list'],
  }, ({ instance }) => <Conversations instance={instance} />);
}

export function registerDoomAtom(): void {
  registerAtom({
    id: 'lambda.doom',
    title: 'Doom',
    description: 'A game in a card. The first thing here to host a buffer it does not control.',
    category: 'Media',
    keywords: ['doom', 'game', 'buffer', 'freedoom', 'easter egg', 'play'],
    origin: 'native',
    // Nothing to configure: a game is a game. The props a buffer card wants are the host's, not
    // the player's -- which size it gets and whether it is full screen, both of which are the
    // card's business rather than the atom's.
    accepts: {},
    repeatable: false,
    supersedes: ['doom'],
    size: { width: 0.42, height: 0.42, minPixels: { width: 320, height: 260 } },
  }, () => <DoomCard />);

  registerAtom({
    id: 'lambda.send',
    title: 'Send',
    category: 'Transport',
    description: 'Carries a value to another desktop, by name.',
    keywords: ['transport', 'channel', 'publish', 'broadcast', 'across'],
    origin: 'native',
    accepts: { channel: { type: 'string', description: 'A name both ends agree on' } },
    size: { width: 0.17, height: 0.12, minPixels: { width: 150, height: 70 } },
    repeatable: true,
    ports: [{ id: 'value', title: 'Value', direction: 'in', carries: ['text', 'number', 'instant', 'conversation'] }],
  }, ({ instance, props }) => <Send instance={instance} props={props} />);

  registerAtom({
    id: 'lambda.receive',
    title: 'Receive',
    category: 'Transport',
    description: 'Gives whatever arrives on a named channel from another desktop.',
    keywords: ['transport', 'channel', 'subscribe', 'listen', 'across'],
    origin: 'native',
    accepts: { channel: { type: 'string', description: 'A name both ends agree on' } },
    size: { width: 0.17, height: 0.12, minPixels: { width: 150, height: 70 } },
    repeatable: true,
    ports: [{ id: 'value', title: 'Value', direction: 'out', carries: ['text', 'number', 'instant', 'conversation'] }],
  }, ({ instance, props }) => <Receive instance={instance} props={props} />);

  registerAtom({
    id: 'lambda.matrix',
    /* A program with an input and an answer is the plainest possible block: give it something,
       it gives something back. The shape every functionality block in LAM-0004 has. */
    ports: [
      { id: 'input', title: 'Input', direction: 'in', carries: ['text', 'number'] },
      { id: 'gave', title: 'Gave', direction: 'out', carries: ['number'] },
      { id: 'said', title: 'Said', direction: 'out', carries: ['text'] },
    ],
    title: 'Matrix',
    description: 'A Matrix program, compiled and run while the surface is up.',
    keywords: ['matrix', 'nil', 'ny', 'code', 'program', 'run', 'compile', 'language'],
    category: 'Work',
    origin: 'native',
    accepts: {
      source: {
        type: 'string',
        description: 'The program. Left alone it starts from a small example.',
        default: '',
      },
    },
    size: { width: 0.34, height: 0.46, minPixels: { width: 260, height: 220 } },
    // More than one is the normal case here: a program and the one you are comparing it against.
    repeatable: true,
  }, ({ instance, props }) => <MatrixCard instance={instance} props={props} />);
}

acceptAtomSwap(import.meta.hot, (module) => {
  (module as { registerNativeAtoms(): void }).registerNativeAtoms();
});

/**
 * A live handle on the shell's own controls.
 *
 * Scope: universal. Not a context, deliberately.
 *
 * ## Why this exists
 *
 * The bar is chrome and it is also a card. The same bar: the same undo button, the same layer
 * selector, the same way into Settings. That is LAM-0003 -- a control built for one home and
 * then rebuilt for another is two controls that drift, and the drift always lands on the person
 * who learned the first one.
 *
 * A card is rendered by the atom registry, which knows nothing about the shell and should not:
 * an atom is a thing that draws, and the moment atoms can reach into shell internals the
 * registry stops being a boundary. So the shell publishes the handful of things the bar needs to
 * do, and anything that can draw a bar reads them from here.
 *
 * A context would not do, because the registry renders atoms through a path the shell's provider
 * tree does not necessarily own, and a card that silently loses its controls when moved is worse
 * than one that never had them.
 *
 * ## What belongs here
 *
 * Only what the shell alone can do: open a thing that covers the surface, change the layer, turn
 * on instruments. Not the lattice, not dispatch, not undo -- those already have a store, and
 * duplicating them here would make two answers to one question.
 */
import type { Keymap } from '../core/keys';
import type { Layer } from './layers';
import type { MotionMode } from './motion';

export interface ShellControls {
  openPalette(): void;
  openViews(): void;
  openLauncher(): void;
  openSettings(): void;
  settingsOpen: boolean;
  toggleInstruments(): void;
  instrumentsOpen: boolean;
  developer: boolean;
  layer: Layer;
  setLayer(next: Layer): void;
  snapMode: boolean;
  setSnapMode(next: boolean): void;
  /** What the person has selected, which decides whether the region controls appear. */
  selected: string | null;
  /**
   * The card they last touched, which the properties pane is about (LAM-0005).
   *
   * Published rather than read from the selection context, for the reason this whole handle
   * exists: a card is rendered by the registry, and the launcher drawn as a card must see the
   * same focus as the launcher drawn as an overlay.
   */
  card: string | null;
  /**
   * Run a command by id, and place an atom into the selected region.
   *
   * Here rather than reachable from the lattice store, because neither is only a lattice change:
   * a command can open Settings, leave full screen, or reload the surface. The shell is the only
   * thing that can do all of what a command may ask for, so the shell is what offers it.
   */
  runCommand(id: string): void;
  placeAtom(atom: string): void;
  /**
   * Set full screen aside to show the desktop, or go back to what was set aside.
   *
   * One function because it is one key: which direction it goes is decided by what the surface is
   * currently doing, not by the caller. See `ui/homecoming` for why the way back is held outside
   * the document.
   */
  goHome(): void;
  /** Is there something to go back to? What makes the key a toggle rather than a one-way door. */
  homeHeld: boolean;
  /** Is anything full screen? Published so the bar can say which way the key will go. */
  staged: boolean;
  /**
   * The settings a surface keeps about itself.
   *
   * Here because Settings is a card now, and a card cannot be handed props by the shell. They
   * are settings *of the surface* rather than of the lattice, which is why they are not in the
   * document: a person's preference for reduced motion is theirs, not part of an arrangement
   * they might share.
   */
  theme: string;
  toggleTheme(): void;
  motion: MotionMode;
  setMotion(next: MotionMode): void;
  setDeveloper(next: boolean): void;
  keymap: Keymap;
  setKeymap(next: Keymap): void;
  toLegacy(): void;
  /**
   * Put a summoned screen on the desktop and stop summoning it.
   *
   * The connective tissue the second homes were missing. A card can be reached through the
   * launcher by somebody who already knows it exists, which is no way to find out that it does.
   * Pinning is where you would look: you have the thing open, you want to keep it, so you say so
   * where it is.
   */
  pin(atom: string): void;
  /** Is one of these already on the surface? A pin is a one-way door, so it should say so. */
  pinned(atom: string): boolean;
  /**
   * Bring an entry from the bar onto the surface. See `apps.ts`.
   *
   * `at` is given by a drag -- fractions of the surface, where you let go -- and withheld by a
   * click. That difference is the whole of what makes the two gestures mean different things:
   * a drag says where, so it is obeyed and the card floats there; a click says only *bring it*,
   * so the surface decides, and what it decides from is whether something has the screen.
   */
  summon(app: string, at?: { x: number; y: number }): void;
  /** Whether this person has asked for these as a pane down the side rather than as cards. */
  panes: boolean;
  setPanes(next: boolean): void;
}

let controls: ShellControls | null = null;
let revision = 0;
const listeners = new Set<() => void>();

/**
 * The shell says what it can currently do.
 *
 * Called on every render of the shell, so the handle never goes stale -- but it bumps the
 * revision only when something actually differs, or every shell render would wake every bar.
 */
export function publishShell(next: ShellControls): void {
  if (controls && same(controls, next)) { controls = next; return; }
  controls = next;
  revision += 1;
  for (const listener of listeners) listener();
}

function same(a: ShellControls, b: ShellControls): boolean {
  return a.settingsOpen === b.settingsOpen
    && a.homeHeld === b.homeHeld
    && a.staged === b.staged
    && a.instrumentsOpen === b.instrumentsOpen
    && a.developer === b.developer
    && a.layer === b.layer
    && a.snapMode === b.snapMode
    && a.selected === b.selected
    && a.card === b.card
    && a.theme === b.theme
    && a.motion === b.motion
    && a.panes === b.panes
    // By identity: the keymap is replaced wholesale when it changes, never mutated.
    && a.keymap === b.keymap;
}

export function shellRevision(): number {
  return revision;
}

export function subscribeShell(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What the shell can do, or nothing if a bar is drawn somewhere without one. */
export function shellControls(): ShellControls | null {
  return controls;
}

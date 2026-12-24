/**
 * Chords.
 *
 * Scope: universal. Pure -- takes an event-shaped thing rather than a `KeyboardEvent`, so this
 * can be reasoned about and tested without a DOM.
 *
 * ## Why a keymap rather than a pile of `if`s
 *
 * The handler this replaces had a bug that is almost guaranteed by the shape of the code: one
 * branch checked ctrl and the key, another checked ctrl, shift and the same key, and the first
 * did not exclude shift -- so `ctrl-shift-K` opened the palette *and* the overview. Nobody wrote
 * that; it fell out of matching loosely.
 *
 * Matching here is **exact on every modifier**. A chord that does not mention shift does not
 * fire when shift is held. That single rule removes the whole class, and makes a conflict
 * something that can be detected and shown rather than something that happens.
 *
 * ## Why ctrl and meta are one modifier
 *
 * Written `ctrl`, matched against either. One surface, two platforms, and a person who learned
 * the chord on one of them should not have to learn it again -- nor should a shipped default
 * have to be written twice and then drift.
 */

export interface Chord {
  /** Lower-case, as `KeyboardEvent.key` gives it: `k`, `escape`, `/`, `arrowleft`. */
  key: string;
  /** Control on Linux and Windows, Command on a Mac. One idea, matched against either. */
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** The shape of a key event, with nothing else from the DOM. */
export interface Pressed {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Does this press mean this chord?
 *
 * Every modifier is compared, including the ones the chord does not ask for. A chord with no
 * shift genuinely means "no shift".
 */
export function matches(pressed: Pressed, chord: Chord): boolean {
  if (pressed.key.toLowerCase() !== chord.key) return false;
  if ((pressed.ctrlKey || pressed.metaKey) !== (chord.ctrl === true)) return false;
  if (pressed.shiftKey !== (chord.shift === true)) return false;
  if (pressed.altKey !== (chord.alt === true)) return false;
  return true;
}

/** `ctrl+shift+k` -- the storable form, and what a person types when rebinding. */
export function parseChord(text: string): Chord | null {
  const parts = text.toLowerCase().split('+').map((part) => part.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key) return null;
  const chord: Chord = { key };
  for (const part of parts) {
    if (part === 'ctrl' || part === 'cmd' || part === 'meta' || part === 'control') chord.ctrl = true;
    else if (part === 'shift') chord.shift = true;
    else if (part === 'alt' || part === 'option') chord.alt = true;
    else return null; // An unknown modifier is a typo, and a typo that binds nothing is worse.
  }
  return chord;
}

export function formatChord(chord: Chord, mac = false): string {
  const parts: string[] = [];
  if (chord.ctrl) parts.push(mac ? '⌘' : 'ctrl');
  if (chord.shift) parts.push(mac ? '⇧' : 'shift');
  if (chord.alt) parts.push(mac ? '⌥' : 'alt');
  parts.push(chord.key.length === 1 ? chord.key.toUpperCase() : chord.key);
  return mac ? parts.join('') : parts.join('-');
}

export const chordText = (chord: Chord): string =>
  [...(chord.ctrl ? ['ctrl'] : []), ...(chord.shift ? ['shift'] : []), ...(chord.alt ? ['alt'] : []), chord.key].join('+');

/** Everything a chord can do here. Adding one means answering what it is called. */
export const ACTIONS = [
  'palette', 'arrangements', 'forward', 'back', 'launcher', 'settings', 'instruments',
  'wiring', 'stage', 'leave', 'home', 'clear', 'undo', 'redo',
] as const;
export type Action = (typeof ACTIONS)[number];

export const ACTION_TITLE: Record<Action, string> = {
  palette: 'Commands',
  arrangements: 'Arrangements',
  forward: 'Next arrangement',
  back: 'Previous arrangement',
  launcher: 'Installed',
  settings: 'Settings',
  instruments: 'Instruments',
  wiring: 'Wiring layer',
  stage: 'Full screen the selected card',
  leave: 'Leave full screen',
  home: 'Show the desktop, or go back',
  clear: 'Clear the surface',
  undo: 'Undo',
  redo: 'Redo',
};

export type Keymap = Record<Action, Chord>;

/**
 * What the surface ships with.
 *
 * Chosen to agree with what desktops already do wherever one exists -- ctrl-K for a command
 * palette, Escape to leave something full screen -- because a chord somebody already knows costs
 * nothing to learn and a clever one costs them every time.
 */
export const DEFAULT_KEYS: Keymap = {
  palette: { key: 'k', ctrl: true },
  arrangements: { key: 'k', ctrl: true, shift: true },
  /*
    The chord every Linux desktop already uses to change workspace, for the thing an arrangement
    most resembles. Borrowed rather than invented: somebody who flicks between two arrangements
    all day is the person a clever binding costs the most.
  */
  forward: { key: 'arrowright', ctrl: true, alt: true },
  back: { key: 'arrowleft', ctrl: true, alt: true },
  launcher: { key: 'o', ctrl: true },
  settings: { key: ',', ctrl: true },
  instruments: { key: 'i', ctrl: true, shift: true },
  wiring: { key: 'w', ctrl: true, shift: true },
  stage: { key: 'f', ctrl: true, shift: true },
  leave: { key: 'escape' },
  /*
    What GNOME, KDE and Windows all use for "show me my desktop". The same reasoning as the
    arrangement chords: somebody who already reaches for this will reach for it here, and the
    return trip being the same key is what every one of those desktops does too.
  */
  home: { key: 'd', ctrl: true, alt: true },
  clear: { key: 'd', ctrl: true, shift: true },
  undo: { key: 'z', ctrl: true },
  redo: { key: 'z', ctrl: true, shift: true },
};

/**
 * Which actions share a chord.
 *
 * Shown rather than prevented. Somebody rebinding is mid-thought, and a surface that refuses the
 * first half of a swap makes swapping two chords impossible without a scratch binding. Saying
 * "these two are the same" lets them finish.
 */
export function conflicts(keymap: Keymap): Action[][] {
  const byChord = new Map<string, Action[]>();
  for (const action of ACTIONS) {
    const text = chordText(keymap[action]);
    const found = byChord.get(text);
    if (found) found.push(action);
    else byChord.set(text, [action]);
  }
  return [...byChord.values()].filter((actions) => actions.length > 1);
}

/** What this press means, or nothing. The first match wins; conflicts are reported, not resolved. */
export function actionFor(pressed: Pressed, keymap: Keymap): Action | null {
  for (const action of ACTIONS) if (matches(pressed, keymap[action])) return action;
  return null;
}

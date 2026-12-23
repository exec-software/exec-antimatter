/**
 * The keymap in force.
 *
 * Scope: universal. Stored per person, merged over the shipped defaults -- merged rather than
 * replaced, so a chord added in a later version arrives bound instead of arriving dead for
 * everybody who has ever opened the settings screen.
 */
import { ACTIONS, DEFAULT_KEYS, type Chord, type Keymap, parseChord, chordText } from '../core/keys';

const KEY = 'antimatter.lambda.keys';

export function storedKeymap(): Keymap {
  const keymap = { ...DEFAULT_KEYS };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return keymap;
    const saved = JSON.parse(raw) as Record<string, string>;
    for (const action of ACTIONS) {
      const chord = typeof saved[action] === 'string' ? parseChord(saved[action]) : null;
      // A binding that no longer parses falls back to the default rather than vanishing: an
      // action nobody can reach is worse than one reachable by the chord it shipped with.
      if (chord) keymap[action] = chord;
    }
  } catch { /* unreadable storage is not a reason to have no keys */ }
  return keymap;
}

export function storeKeymap(keymap: Keymap): void {
  try {
    const saved: Record<string, string> = {};
    for (const action of ACTIONS) saved[action] = chordText(keymap[action]);
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch { /* private mode */ }
}

/**
 * Read a chord from a key press, for a rebinding control.
 *
 * Returns null while only modifiers are held, which is what makes "press the chord you want"
 * work: somebody holding ctrl on the way to ctrl-shift-F would otherwise have bound ctrl.
 */
export function chordFromEvent(event: KeyboardEvent): Chord | null {
  const key = event.key.toLowerCase();
  if (key === 'control' || key === 'shift' || key === 'alt' || key === 'meta') return null;
  const chord: Chord = { key };
  if (event.ctrlKey || event.metaKey) chord.ctrl = true;
  if (event.shiftKey) chord.shift = true;
  if (event.altKey) chord.alt = true;
  return chord;
}

/**
 * Should a press be treated as a chord at all?
 *
 * Not while somebody is typing, unless they held a modifier. A bare Escape still gets through,
 * because leaving is the one thing that must work from inside a text box -- it is what people
 * press when they feel stuck, and a surface that ignores it there has trapped them.
 */
export function shouldHandle(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return true;
  if (event.key === 'Escape') return true;
  const target = event.target as HTMLElement | null;
  if (!target) return true;
  const tag = target.tagName;
  return !(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable);
}

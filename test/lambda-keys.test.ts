import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACTIONS, DEFAULT_KEYS, actionFor, chordText, conflicts, formatChord, matches, parseChord,
  type Pressed,
} from '../lambda/core/keys';

const press = (key: string, mods: Partial<Pressed> = {}): Pressed =>
  ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

test('a chord that does not mention shift does not fire when shift is held', () => {
  // The bug this replaces: ctrl-shift-K opened the palette and the overview, because the
  // palette's check never excluded shift. Matching exactly removes the whole class.
  assert.equal(matches(press('k', { ctrlKey: true }), DEFAULT_KEYS.palette), true);
  assert.equal(matches(press('K', { ctrlKey: true, shiftKey: true }), DEFAULT_KEYS.palette), false);
  assert.equal(matches(press('K', { ctrlKey: true, shiftKey: true }), DEFAULT_KEYS.arrangements), true);
});

test('one press means one action', () => {
  assert.equal(actionFor(press('k', { ctrlKey: true }), DEFAULT_KEYS), 'palette');
  assert.equal(actionFor(press('K', { ctrlKey: true, shiftKey: true }), DEFAULT_KEYS), 'arrangements');
  assert.equal(actionFor(press('k'), DEFAULT_KEYS), null, 'a bare letter is typing, not a command');
});

test('ctrl and command are one modifier', () => {
  // A person who learned the chord on one platform should not have to learn it again.
  assert.equal(matches(press('k', { metaKey: true }), DEFAULT_KEYS.palette), true);
  assert.equal(matches(press('k', { ctrlKey: true }), DEFAULT_KEYS.palette), true);
});

test('alt is compared too', () => {
  assert.equal(matches(press('k', { ctrlKey: true, altKey: true }), DEFAULT_KEYS.palette), false);
});

test('escape needs no modifier and refuses one', () => {
  assert.equal(matches(press('Escape'), DEFAULT_KEYS.leave), true);
  assert.equal(matches(press('Escape', { shiftKey: true }), DEFAULT_KEYS.leave), false);
});

test('chords round-trip through text', () => {
  for (const action of ACTIONS) {
    const chord = DEFAULT_KEYS[action];
    assert.deepEqual(parseChord(chordText(chord)), chord, `${action} should survive a round trip`);
  }
});

test('parsing accepts the names people actually type', () => {
  assert.deepEqual(parseChord('cmd+k'), { key: 'k', ctrl: true });
  assert.deepEqual(parseChord('Control+Shift+K'), { key: 'k', ctrl: true, shift: true });
  assert.deepEqual(parseChord('option+a'), { key: 'a', alt: true });
});

test('an unknown modifier is refused rather than ignored', () => {
  // Ignoring it would bind a different chord from the one that was typed, silently.
  assert.equal(parseChord('hyper+k'), null);
  assert.equal(parseChord(''), null);
});

test('chords read differently on a Mac', () => {
  assert.equal(formatChord({ key: 'k', ctrl: true }), 'ctrl-K');
  assert.equal(formatChord({ key: 'k', ctrl: true }, true), '⌘K');
  assert.equal(formatChord({ key: 'escape' }), 'escape');
});

test('the shipped keymap has no conflicts', () => {
  assert.deepEqual(conflicts(DEFAULT_KEYS), []);
});

test('a conflict is reported rather than prevented', () => {
  // Somebody rebinding is mid-thought, and refusing the first half of a swap makes swapping two
  // chords impossible without a scratch binding.
  const clash = { ...DEFAULT_KEYS, launcher: { key: 'k', ctrl: true } };
  assert.deepEqual(conflicts(clash), [['palette', 'launcher']]);
});

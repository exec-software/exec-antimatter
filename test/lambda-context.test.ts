/**
 * The menu under the pointer.
 *
 * It holds no list of its own: it is the commands that say what they act on, filtered to what is
 * under the pointer. These check the two halves of that -- that the structural commands declare a
 * subject and the whole-surface ones do not, and that the one shortcut which would make the menu
 * dangerous is not taken.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commands } from '../lambda/core/commands';
import { emptyLattice } from '../lambda/core/lattice';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const all = () => commands();
const context = { lattice: emptyLattice(), selected: 'c-1', canUndo: false, canRedo: false, card: 'm-1' };

test('what you can do to a region, and to a card, says so', () => {
  const by = new Map(all().map((command) => [command.id, command.subject]));
  for (const id of ['lattice.split-across', 'lattice.split-down', 'lattice.close-cell',
                    'lattice.as-field', 'lattice.tile-grid', 'card.layout']) {
    assert.equal(by.get(id), 'cell', `${id} acts on a region and should say so`);
  }
  for (const id of ['lattice.break-apart', 'lattice.gather', 'card.leave-full-screen']) {
    assert.equal(by.get(id), 'card', `${id} acts on a card and should say so`);
  }
});

test('a command that replaces the whole surface names no subject', () => {
  const by = new Map(all().map((command) => [command.id, command.subject]));
  for (const id of ['shell.theme', 'shell.snap', 'shell.views', 'shell.forget', 'shell.legacy',
                    'edit.undo', 'edit.redo']) {
    assert.equal(by.get(id), undefined,
      `${id} is not about anything you can point at, so it belongs in the palette`);
  }
});

test('Core Personalize is available without a card or selected region', () => {
  const personalize = all().find((command) => command.id === 'shell.personalize');
  assert.equal(personalize?.subject, 'core');
  const bareCore = { ...context, selected: null, card: null };
  assert.equal(personalize?.available(bareCore), true);
  assert.deepEqual(personalize?.run(bareCore), { shell: 'personalize' });
});

test('deleting a division is one of the things a region offers', () => {
  const offered = all().filter((command) => command.subject === 'cell' && command.available(context));
  const close = offered.find((command) => command.id === 'lattice.close-cell');
  assert.ok(close, 'a division you made with two clicks took reading the source to get rid of');
  assert.match(close.title, /region/i);
});

/**
 * The menu does not listen to the window.
 *
 * It did, with capture, and Enter ran whatever was highlighted wherever the keystroke was aimed:
 * press Enter in the composer with a menu open behind it and the surface splits itself in two.
 * The menu takes focus and handles its own keys instead. This is a source check because the
 * failure is the absence of a line, which nothing else can notice.
 */
test('a keystroke meant for something else cannot run a command from the menu', () => {
  const source = read('lambda/ui/Context.tsx');
  assert.ok(!/window\.addEventListener\(\s*'keydown'/.test(source),
    'a menu that acts on keys aimed elsewhere is worse than a menu with no keys');
  assert.match(source, /onKeyDown=\{onKey\}/, 'keys belong to the menu element');
  assert.match(source, /tabIndex=\{-1\}/, 'which means it has to be able to hold focus');
  assert.match(source, /box\.current\?\.focus\(\)/, 'and has to take it when it opens');
});

test('the menu leaves the inside of a card alone', () => {
  const shell = read('lambda/ui/LambdaShell.tsx');
  assert.match(shell, /closest\('\.lam-hosted, input, textarea, \[contenteditable="true"\]'\)/,
    'a guest application, a text field and a selection each have their own menu to offer');
});

test('the card handle and resize grip select the card instead of the Core', () => {
  const cells = read('lambda/ui/Cells.tsx');
  const shell = read('lambda/ui/LambdaShell.tsx');
  assert.match(cells, /data-lam-card-frame=\{molecule\.id\}/);
  assert.match(shell, /closest<HTMLElement>\('\[data-lam-card\], \[data-lam-card-frame\]'\)/);
  assert.match(shell, /cardTarget\?\.dataset\.lamCardFrame/);
});

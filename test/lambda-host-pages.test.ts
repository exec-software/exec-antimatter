/**
 * Antimatter's own screens, as cards.
 *
 * Settings, the model library, the environment editor and the rest were written to own a window.
 * Lambda has no windows, so each one becomes an atom and the set becomes a package -- derived
 * from what the host already declares rather than written down a second time.
 *
 * The failure these are written against is the one the derivation exists to prevent: the list of
 * screens and the list of cards going out of step, which shows up as a screen that is in the
 * application and not in the launcher, or a launcher entry that opens nothing.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { adoptHostPages } from '../lambda/ui/host-pages';
import { atomSpec, catalogue } from '../lambda/ui/registry';
import { packages, uninstall } from '../lambda/core/packages';
import type { HostPage } from '../renderer/src/chatSurface';

const page = (id: string, title: string, says = `The ${title} screen`): HostPage =>
  ({ id, title, says, render: () => null }) as unknown as HostPage;

const screens = () => catalogue().filter((atom) => atom.id.startsWith('antimatter.page.'));
const pack = () => packages().find((entry) => entry.id === 'antimatter.screens');

test('every screen the host offers becomes a card you can place', () => {
  adoptHostPages([page('settings', 'Settings'), page('library', 'Model library')]);

  assert.deepEqual(
    screens().map((atom) => atom.id).sort(),
    ['antimatter.page.library', 'antimatter.page.settings'],
  );
  const settings = atomSpec('antimatter.page.settings')!;
  assert.equal(settings.title, 'Settings');
  assert.equal(settings.description, 'The Settings screen');
  assert.equal(settings.category, 'Antimatter');
  assert.equal(settings.origin, 'adapted', 'these were not designed for a card and should say so');
});

test('a screen holds the application state, so there is only ever one of it', () => {
  adoptHostPages([page('settings', 'Settings')]);
  assert.equal(atomSpec('antimatter.page.settings')!.repeatable, false,
    'two settings screens would be two views competing over one thing');
});

test('the launcher learns about them without anyone writing the list twice', () => {
  adoptHostPages([page('settings', 'Settings'), page('library', 'Model library')]);

  const installed = pack();
  assert.ok(installed, 'the screens should arrive as a package');
  assert.equal(installed.title, 'Antimatter screens');
  assert.deepEqual(installed.blocks.map((block) => block.atom).sort(),
    ['antimatter.page.library', 'antimatter.page.settings']);
  /* Each block says what the host says, rather than a second description free to disagree. */
  const block = installed.blocks.find((entry) => entry.atom === 'antimatter.page.library')!;
  assert.equal(block.title, 'Model library');
  assert.equal(block.does, 'The Model library screen');
});

test('a screen renamed in the host is renamed in the launcher', () => {
  adoptHostPages([page('library', 'Model library')]);
  adoptHostPages([page('library', 'Models', 'Everything installed, and everything available')]);

  assert.equal(atomSpec('antimatter.page.library')!.title, 'Models');
  const block = pack()!.blocks.find((entry) => entry.atom === 'antimatter.page.library')!;
  assert.equal(block.title, 'Models');
  assert.equal(block.does, 'Everything installed, and everything available');
  assert.equal(pack()!.blocks.length, 1, 'renamed, not duplicated');
});

test('a host with no screens leaves no package behind', () => {
  adoptHostPages([page('settings', 'Settings')]);
  assert.ok(pack(), 'installed first, so the removal is the thing being tested');

  adoptHostPages([]);
  assert.equal(pack(), undefined, 'a package of nothing is a launcher entry that opens nothing');
});

test('the screens are their own package, not blocks bolted onto the chat', () => {
  adoptHostPages([page('settings', 'Settings')]);
  const chat = packages().find((entry) => entry.id === 'antimatter');
  if (chat) {
    const strays = chat.blocks.filter((block) => block.atom.startsWith('antimatter.page.'));
    assert.deepEqual(strays, [], 'the chat package is the chat taken apart; these are whole screens');
  }
  uninstall('antimatter.screens');
});

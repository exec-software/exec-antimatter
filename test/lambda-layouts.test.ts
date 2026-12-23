/**
 * An entry is a dynamic unit.
 *
 * Drag it and you get the whole program in its default view; open it and you get what it
 * exposes, with its layouts beside them. These check the part of that which is data rather than
 * drawing: which view is the default, that a layout says what it is for, and that one you made
 * is filed under the package it is of and marked as yours. See LAM-0011.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { installShipped } from '../lambda/ui/installed';
import { defaultView, packageOf } from '../lambda/core/packages';

installShipped();

const antimatter = () => packageOf('antimatter')!;

test('the default view of the kit is the pieces, not the glued-together model', () => {
  const main = defaultView(antimatter());
  assert.ok(main, 'a package with no default is a package you cannot simply drag on');
  assert.equal(main.id, 'antimatter.desk',
    'a kit whose default is the assembled application is not a kit, whatever the manifest says');
});

test('the assembled application is still there, one gesture away', () => {
  const assembled = antimatter().views.find((view) => view.id === 'antimatter.chat');
  assert.ok(assembled, 'what changed is which of the two you have to ask for, not whether it exists');
  assert.ok(!assembled.default);
  assert.deepEqual(assembled.tags, ['as an application']);
});

test('every shipped layout says what it is for', () => {
  for (const view of antimatter().views) {
    assert.ok(view.tags && view.tags.length > 0,
      `${view.id} offers no tag, and two product names are not enough to choose between`);
    assert.ok(view.says.length > 20, `${view.id} needs a sentence; a name is not a preview`);
  }
});

test('a shipped layout never claims to be yours', () => {
  for (const view of antimatter().views) {
    assert.ok(!view.mine, `${view.id} is the developer's arrangement and may not say otherwise`);
  }
});

test('each layout builds a lattice that stands on its own', () => {
  for (const view of antimatter().views) {
    const built = view.build();
    assert.ok(built.root, `${view.id} built nothing`);
    assert.notEqual(view.build(), built, 'built on demand, so opening one twice is two arrangements');
  }
});

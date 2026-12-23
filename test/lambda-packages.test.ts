import assert from 'node:assert/strict';
import test from 'node:test';
import { type Package, defaultView, search } from '../lambda/core/packages';

const kit = (over: Partial<Package> = {}): Package => ({
  id: 'kit', title: 'Flower kit', by: 'Someone', version: '1',
  says: 'Builds a flower.',
  blocks: [
    { id: 'stem', title: 'Stem', does: 'Holds the thing up.', gives: ['support'] },
    { id: 'petal', title: 'Petal', does: 'Colour.', takes: ['support'] },
  ],
  views: [
    { id: 'flower', title: 'Flower', says: 'What the box shows.', build: () => ({} as never), default: true },
    { id: 'parts', title: 'Parts', says: 'Laid out separately.', build: () => ({} as never) },
  ],
  ...over,
});

test('the default view is the one you get by dragging the package on', () => {
  assert.equal(defaultView(kit())?.id, 'flower');
});

test('with none marked, the first view stands in', () => {
  const pack = kit({ views: [{ id: 'only', title: 'Only', says: '', build: () => ({} as never) }] });
  assert.equal(defaultView(pack)?.id, 'only');
});

test('a package with no views has no default rather than throwing', () => {
  assert.equal(defaultView(kit({ views: [] })), undefined);
});

test('an empty search returns everything whole', () => {
  const [found] = search('', [kit()]);
  assert.equal(found.blocks.length, 2);
  assert.equal(found.views.length, 2);
});

test('matching the package shows all of it, not only the matching parts', () => {
  // Somebody who typed the package's name wants the package, and filtering its contents down to
  // the pieces that happen to repeat the name would hide most of what they asked for.
  const [found] = search('flower kit', [kit()]);
  assert.equal(found.blocks.length, 2);
});

test('matching a piece shows that piece', () => {
  const [found] = search('petal', [kit()]);
  assert.equal(found.blocks.length, 1);
  assert.equal(found.blocks[0].id, 'petal');
  assert.equal(found.views.length, 0);
});

test('a piece is found by what it carries', () => {
  // The question "what can I plug into this" is a search, not a separate feature.
  const [found] = search('support', [kit()]);
  assert.deepEqual(found.blocks.map((b) => b.id), ['stem', 'petal']);
});

test('a piece is found by what it does, not only by its name', () => {
  const [found] = search('holds', [kit()]);
  assert.deepEqual(found.blocks.map((b) => b.id), ['stem']);
});

test('a package nothing matches is left out entirely', () => {
  assert.deepEqual(search('aeroplane', [kit()]), []);
});

test('searching is case-insensitive', () => {
  assert.equal(search('PETAL', [kit()])[0].blocks.length, 1);
});

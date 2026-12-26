/**
 * Reading what somebody typed into a properties field.
 *
 * The pane itself is a judgement you check by looking at it. This is the part that is a rule.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PropertySpec } from '../lambda/core/atom';
import { readTyped } from '../lambda/ui/fields';

const spec = (over: Partial<PropertySpec>): PropertySpec =>
  ({ type: 'string', description: 'a thing', ...over } as PropertySpec);

test('a string is taken as typed, empty included', () => {
  assert.equal(readTyped(spec({}), 'Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(readTyped(spec({}), ''), '', 'clearing a text box means empty, not unchanged');
});

test('half a number leaves the old value alone', () => {
  // undefined means "leave it", not "clear it". A pane that wrote on every keystroke would make
  // a number box impossible to use: `-` and `1e` are both states you type through.
  const number = spec({ type: 'number' });
  assert.equal(readTyped(number, '-'), undefined);
  assert.equal(readTyped(number, ''), undefined);
  assert.equal(readTyped(number, 'twelve'), undefined);
  assert.equal(readTyped(number, '12'), 12);
  assert.equal(readTyped(number, ' 12.5 '), 12.5);
});

test('a number is clamped where it is typed, not where it is drawn', () => {
  // resolveProps clamps for the draw. Storing past the limit would show the limit while the box
  // went on claiming something else.
  const gauge = spec({ type: 'number', min: 1, max: 10 });
  assert.equal(readTyped(gauge, '40'), 10);
  assert.equal(readTyped(gauge, '-3'), 1);
});

test('an enum takes only what it offers', () => {
  const hours = spec({ type: 'enum', values: ['24', '12'] });
  assert.equal(readTyped(hours, '12'), '12');
  assert.equal(readTyped(hours, '13'), undefined);
});

test('a boolean reads the two words and nothing else', () => {
  const flag = spec({ type: 'boolean' });
  assert.equal(readTyped(flag, 'true'), true);
  assert.equal(readTyped(flag, 'false'), false);
  assert.equal(readTyped(flag, 'yes'), undefined);
});

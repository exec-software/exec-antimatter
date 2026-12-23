import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { alreadyBonded, compatible, feeding, wouldCycle, type Bond, type Port } from '../lambda/core/wiring';

const out = (id: string, carries: string[], multiple?: boolean): Port =>
  ({ id, title: id, direction: 'out', carries, multiple });
const inp = (id: string, carries: string[], multiple?: boolean): Port =>
  ({ id, title: id, direction: 'in', carries, multiple });

test('an output joins an input that takes what it carries', () => {
  const fit = compatible(out('time', ['instant']), inp('at', ['instant']));
  assert.equal(fit.compatible, true);
  if (fit.compatible) assert.equal(fit.carries, 'instant');
});

test('a connection starts at an output', () => {
  const fit = compatible(inp('a', ['x']), inp('b', ['x']));
  assert.equal(fit.compatible, false);
  if (!fit.compatible) assert.match(fit.because, /is an input/);
});

test('a connection ends at an input', () => {
  const fit = compatible(out('a', ['x']), out('b', ['x']));
  assert.equal(fit.compatible, false);
  if (!fit.compatible) assert.match(fit.because, /is an output/);
});

test('types that do not meet are refused, and the refusal says both sides', () => {
  const fit = compatible(out('time', ['instant']), inp('path', ['file']));
  assert.equal(fit.compatible, false);
  // The point of the message: somebody who got this wrong can see why without guessing.
  if (!fit.compatible) {
    assert.match(fit.because, /instant/);
    assert.match(fit.because, /file/);
  }
});

test('one shared type out of several is enough', () => {
  const fit = compatible(out('a', ['text', 'instant']), inp('b', ['number', 'instant']));
  assert.equal(fit.compatible, true);
  if (fit.compatible) assert.equal(fit.carries, 'instant');
});

test('an input that takes one at a time refuses a second', () => {
  const bonds: Bond[] = [{ id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'b', port: 'i' } }];
  const fit = compatible(out('o', ['x']), inp('i', ['x']), bonds, { atom: 'b', port: 'i' });
  assert.equal(fit.compatible, false);
  if (!fit.compatible) assert.match(fit.because, /one at a time/);
});

test('an input that says it merges accepts a second', () => {
  const bonds: Bond[] = [{ id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'b', port: 'i' } }];
  const fit = compatible(out('o', ['x']), inp('i', ['x'], true), bonds, { atom: 'b', port: 'i' });
  assert.equal(fit.compatible, true);
});

test('an output feeds as many things as like', () => {
  // No limit is checked on the from side at all: a value can be read by anything.
  const bonds: Bond[] = [{ id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'b', port: 'i' } }];
  const fit = compatible(out('o', ['x']), inp('i', ['x']), bonds, { atom: 'c', port: 'i' });
  assert.equal(fit.compatible, true);
});

test('a missing port is refused rather than throwing', () => {
  const fit = compatible(undefined, inp('i', ['x']));
  assert.equal(fit.compatible, false);
});

test('an atom cannot feed itself', () => {
  assert.equal(wouldCycle([], { atom: 'a', port: 'o' }, { atom: 'a', port: 'i' }), true);
});

test('a loop around three atoms is found', () => {
  const bonds: Bond[] = [
    { id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'b', port: 'i' } },
    { id: 'b2', from: { atom: 'b', port: 'o' }, to: { atom: 'c', port: 'i' } },
  ];
  assert.equal(wouldCycle(bonds, { atom: 'c', port: 'o' }, { atom: 'a', port: 'i' }), true);
});

test('a diamond is not a loop', () => {
  // a feeds b and c, both feed d. Every path still runs one way.
  const bonds: Bond[] = [
    { id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'b', port: 'i' } },
    { id: 'b2', from: { atom: 'a', port: 'o' }, to: { atom: 'c', port: 'i' } },
    { id: 'b3', from: { atom: 'b', port: 'o' }, to: { atom: 'd', port: 'i' } },
  ];
  assert.equal(wouldCycle(bonds, { atom: 'c', port: 'o' }, { atom: 'd', port: 'i' }), false);
});

test('the same connection twice is recognised', () => {
  const bonds: Bond[] = [{ id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'b', port: 'i' } }];
  assert.equal(alreadyBonded(bonds, { atom: 'a', port: 'o' }, { atom: 'b', port: 'i' }), true);
  assert.equal(alreadyBonded(bonds, { atom: 'a', port: 'o' }, { atom: 'c', port: 'i' }), false);
});

test('what feeds an input can be asked for', () => {
  const bonds: Bond[] = [
    { id: 'b1', from: { atom: 'a', port: 'o' }, to: { atom: 'd', port: 'i' } },
    { id: 'b2', from: { atom: 'b', port: 'o' }, to: { atom: 'd', port: 'i' } },
    { id: 'b3', from: { atom: 'c', port: 'o' }, to: { atom: 'e', port: 'i' } },
  ];
  assert.deepEqual(feeding(bonds, { atom: 'd', port: 'i' }).map((b) => b.id), ['b1', 'b2']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { Journal, atLeast, matches, type Entry } from '../lambda/core/journal';

const entry = (over: Partial<Entry> = {}): Omit<Entry, 'seq'> => ({
  at: 1000, source: 'lattice', level: 'info', message: 'something happened', ...over,
});

test('entries come back in the order they were written', () => {
  const journal = new Journal();
  journal.write(entry({ message: 'first' }));
  journal.write(entry({ message: 'second' }));
  journal.write(entry({ message: 'third' }));
  assert.deepEqual(journal.read().map((e) => e.message), ['first', 'second', 'third']);
  // Sequence numbers, not timestamps, are what order these: two things in the same millisecond
  // is the normal case and a tie there would scramble exactly the moment being investigated.
  assert.deepEqual(journal.read().map((e) => e.seq), [1, 2, 3]);
});

test('the oldest are dropped rather than growing without limit', () => {
  const journal = new Journal(3);
  for (const n of [1, 2, 3, 4, 5]) journal.write(entry({ message: String(n) }));
  assert.equal(journal.held, 3);
  assert.deepEqual(journal.read().map((e) => e.message), ['3', '4', '5']);
});

test('filtering by source, level and text', () => {
  const journal = new Journal();
  journal.write(entry({ source: 'reload', level: 'error', message: 'build failed' }));
  journal.write(entry({ source: 'lattice', level: 'info', message: 'place-molecule' }));
  journal.write(entry({ source: 'permission', level: 'warn', message: 'refused connect' }));

  assert.equal(journal.read({ sources: ['reload'] }).length, 1);
  assert.equal(journal.read({ levels: ['warn', 'error'] }).length, 2);
  assert.equal(journal.read({ text: 'FAILED' }).length, 1, 'text matching ignores case');
});

test('text matching reaches into the fields', () => {
  // The reason fields are structured rather than pasted into the message: they stay queryable
  // without anybody having to have written them into the sentence.
  const journal = new Journal();
  journal.write(entry({ message: 'refused', fields: { operation: 'set-atom-props' } }));
  assert.equal(journal.read({ text: 'set-atom-props' }).length, 1);
});

test('everything about one subject, in order', () => {
  const journal = new Journal();
  journal.write(entry({ subject: 'm-doom', message: 'placed' }));
  journal.write(entry({ subject: 'm-clock', message: 'placed' }));
  journal.write(entry({ subject: 'm-doom', message: 'went amber' }));
  assert.deepEqual(journal.about('m-doom').map((e) => e.message), ['placed', 'went amber']);
});

test('a tally counts what is held', () => {
  const journal = new Journal();
  journal.write(entry({ level: 'error' }));
  journal.write(entry({ level: 'error' }));
  journal.write(entry({ level: 'info' }));
  assert.deepEqual(journal.tally(), { debug: 0, info: 1, warn: 0, error: 2 });
});

test('levels order so a floor can be set', () => {
  assert.equal(atLeast('error', 'warn'), true);
  assert.equal(atLeast('debug', 'info'), false);
  assert.equal(atLeast('warn', 'warn'), true);
});

test('since excludes anything older', () => {
  const journal = new Journal();
  journal.write(entry({ at: 500 }));
  journal.write(entry({ at: 1500 }));
  assert.equal(journal.read({ since: 1000 }).length, 1);
});

test('an empty filter matches everything', () => {
  assert.equal(matches({ seq: 1, ...entry() }, {}), true);
});

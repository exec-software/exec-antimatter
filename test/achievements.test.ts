import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { counters, open, record, rewards, total, view } from '../src/main/achievements';

const fresh = (t: { after(fn: () => void): void }): string => {
  const dir = mkdtempSync(join(tmpdir(), 'antimatter-achievements-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'achievements.json');
  open(file);
  return file;
};

test('a locked tile carries no name, description or criteria', (t) => {
  fresh(t);
  const before = view();
  assert.equal(before.total, total());
  assert.equal(before.unlocked, 0);
  assert.ok(before.tiles.length > 0);
  for (const tile of before.tiles) {
    assert.equal(tile.state, 'locked');
    // The redaction is the feature. A locked tile is a slot and a series and nothing else, so a
    // renderer with devtools open still cannot read what it has not earned.
    assert.deepEqual(Object.keys(tile).sort(), ['series', 'slot', 'state']);
  }
  assert.ok(!JSON.stringify(before).includes('First Light'));
});

test('a counter lights its tile once, and the unlock survives a reopen', (t) => {
  const file = fresh(t);
  const fired = record('messages.sent');
  assert.equal(fired.length, 1);
  assert.equal(fired[0].state === 'unlocked' && fired[0].id, 'first-light');

  // Re-earning is not a thing: the second message lights nothing new.
  assert.deepEqual(record('messages.sent'), []);
  assert.equal(view().unlocked, 1);

  const unlocked = view().tiles.find((tile) => tile.state === 'unlocked');
  assert.ok(unlocked && unlocked.state === 'unlocked');
  assert.equal(unlocked.name, 'First Light');
  assert.ok(unlocked.description.length > 0);

  open(file);
  assert.equal(view().unlocked, 1, 'unlocks are durable');
  assert.equal(counters()['messages.sent'], 2, 'counters keep running past the threshold');
});

test('thresholds are respected and rewards accumulate', (t) => {
  fresh(t);
  record('messages.sent', 999);
  assert.equal(view().unlocked, 1, 'only the first-message tile so far');
  record('messages.sent');
  const ids = view().tiles.filter((tile) => tile.state === 'unlocked').map((tile) => tile.state === 'unlocked' && tile.id);
  assert.ok(ids.includes('thousand-exchanges'), 'the thousandth message lights the long one');
  assert.ok(rewards().some((reward) => reward.kind === 'avatarSkin' && reward.id === 'atoma'));
  // Every reward is cosmetic. Nothing in the catalogue may gate a feature.
  for (const reward of rewards()) assert.ok(['theme', 'avatarSkin', 'badge'].includes(reward.kind));
});

test('rubbish in does not throw or unlock anything', (t) => {
  const file = fresh(t);
  assert.deepEqual(record('not.a.counter'), []);
  assert.deepEqual(record('messages.sent', -5), []);
  assert.deepEqual(record(42), []);
  assert.equal(view().unlocked, 0);

  writeFileSync(file, 'not json at all');
  open(file);
  assert.equal(view().unlocked, 0, 'a corrupt file loses progress rather than breaking startup');

  writeFileSync(file, JSON.stringify({ version: 1, counters: { 'messages.sent': 5 }, unlocked: { 'no-such-tile': 'x' } }));
  open(file);
  assert.equal(view().unlocked, 0, 'an unlock for an id the catalogue dropped is discarded');
});

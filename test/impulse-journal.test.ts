import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { IMPULSE_CONCERN_LIMIT, IMPULSE_JOURNAL_LIMIT } from '../src/api/impulse';
import { emptyDrives } from '../src/main/impulse/drives';
import * as journal from '../src/main/impulse/journal';

const sandbox = (t: { after(fn: () => void): void }): string => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-impulse-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'impulse.json');
  journal.useConfigPath(file);
  return file;
};

const entry = (at: number, over: Partial<Parameters<typeof journal.record>[0]> = {}) =>
  journal.record({
    at,
    impulses: [{ key: 'vitals.gpu.hot', summary: 'hot', weight: 0.8 }],
    drives: emptyDrives(at),
    deliberated: true,
    action: 'note',
    reason: 'writing it down',
    memory: null,
    ...over,
  });

test('drives, concerns and the journal survive a reload', (t) => {
  const file = sandbox(t);

  journal.saveDrives([{ id: 'vigilance', level: 0.8, updatedAt: 5_000 }]);
  journal.rememberConcerns([{ text: 'the GPU runs hot under Vulkan', weight: 0.7, origin: 'vitals' }], 5_000);
  entry(5_000);

  journal.useConfigPath(file);
  assert.equal(journal.drives().find((drive) => drive.id === 'vigilance')?.level, 0.8);
  assert.equal(journal.concerns().length, 1);
  assert.equal(journal.concerns()[0].visits, 1);
  assert.equal(journal.journal().length, 1);
  // A drive absent from the saved file reads back at rest rather than missing.
  assert.equal(journal.drives().find((drive) => drive.id === 'company')?.level, 0);
});

test('a concern restated is one concern with another visit, not a synonym', (t) => {
  sandbox(t);
  journal.rememberConcerns([{ text: 'nemotron does not fit in the carve-out', weight: 0.4 }], 1_000);
  journal.rememberConcerns([{ text: 'nemotron does not fit in the carve-out', weight: 0.9 }], 2_000);

  const concerns = journal.concerns();
  assert.equal(concerns.length, 1);
  assert.equal(concerns[0].visits, 2);
  assert.equal(concerns[0].weight, 0.9, 'the stronger reading wins');
  assert.equal(concerns[0].createdAt, 1_000, 'it is still the same concern');
});

test('a concern nothing refreshes weathers out of the working set', (t) => {
  sandbox(t);
  journal.rememberConcerns([{ text: 'look at the ubatch numbers again', weight: 0.3 }], 0);

  // 0.04 per hour: 0.3 is still above the 0.08 floor after a day, and gone after a fortnight.
  assert.equal(journal.weatherConcerns(24 * 3_600_000).length, 1);
  assert.equal(journal.weatherConcerns(14 * 24 * 3_600_000).length, 0);
});

test('spend is counted from the journal inside a rolling hour', (t) => {
  sandbox(t);
  const now = 10_000_000;
  entry(now - 90 * 60_000, { action: 'speak' });
  entry(now - 30 * 60_000, { action: 'speak' });
  entry(now - 20 * 60_000, { action: 'act', taskId: 'task-1' });
  entry(now - 10 * 60_000, { action: 'sleep' });
  entry(now - 5 * 60_000, { action: 'note', deliberated: false });

  const spend = journal.spendSince(now);
  assert.equal(spend.speech, 1, 'the one from ninety minutes ago has rolled off');
  assert.equal(spend.acts, 1);
  assert.equal(spend.deliberations, 3, 'the three deliberated entries inside the hour');
  assert.equal(journal.lastDeliberationAt(), now - 10 * 60_000);
});

test('contact only moves forward, and satiates nothing by itself', (t) => {
  sandbox(t);
  journal.noteContact(5_000);
  journal.noteContact(1_000);
  assert.equal(journal.lastContactAt(), 5_000);
});

test('a memory reference can be attached to an entry after the fact', (t) => {
  sandbox(t);
  const written = entry(1_000);
  assert.equal(written.memory, null);

  journal.attachMemory(written.id, { store: 'pensieve', ref: 'row-42' });
  assert.deepEqual(journal.journal()[0].memory, { store: 'pensieve', ref: 'row-42' });

  // An unknown id is ignored rather than throwing: the write-back is asynchronous and the entry
  // it answers may have been trimmed by the time the store replies.
  journal.attachMemory('nope', { store: 'pensieve', ref: 'row-43' });
});

test('the journal and the working set are bounded, keeping the newest and the heaviest', (t) => {
  sandbox(t);
  for (let index = 0; index < IMPULSE_JOURNAL_LIMIT + 20; index++) entry(1_000 + index, { reason: `entry ${index}` });
  const rows = journal.journal();
  assert.equal(rows.length, IMPULSE_JOURNAL_LIMIT);
  assert.equal(rows[0].reason, `entry ${IMPULSE_JOURNAL_LIMIT + 19}`);

  journal.rememberConcerns(
    Array.from({ length: IMPULSE_CONCERN_LIMIT + 10 }, (_, index) => ({
      text: `concern ${index}`,
      weight: index / (IMPULSE_CONCERN_LIMIT + 10),
    })),
    2_000
  );
  const concerns = journal.concerns();
  assert.equal(concerns.length, IMPULSE_CONCERN_LIMIT);
  assert.ok(concerns.every((concern) => concern.weight >= concerns[concerns.length - 1].weight));
});

test('an unreadable store starts the loop from rest instead of failing', (t) => {
  const file = sandbox(t);
  writeFileSync(file, '{ this is not json');
  journal.useConfigPath(file);

  assert.equal(journal.journal().length, 0);
  assert.equal(journal.concerns().length, 0);
  assert.ok(journal.drives().every((drive) => drive.level === 0));
});

test('rows from an unknown version are discarded rather than half-read', (t) => {
  const file = sandbox(t);
  writeFileSync(file, JSON.stringify({ version: 2, journal: [{ at: 1, action: 'speak', reason: 'from the future' }] }));
  journal.useConfigPath(file);
  assert.equal(journal.journal().length, 0);
});

test('a journal entry with no usable action or time is refused', (t) => {
  sandbox(t);
  assert.throws(
    () => journal.record({ at: 0, impulses: [], drives: [], deliberated: false, action: 'note', reason: 'no time', memory: null }),
    /needs a time and an action/i
  );
  assert.throws(
    () =>
      journal.record({
        at: 1_000,
        impulses: [],
        drives: [],
        deliberated: false,
        action: 'ponder' as never,
        reason: 'no such action',
        memory: null,
      }),
    /needs a time and an action/i
  );
});

test('forgetting clears everything the loop carried', (t) => {
  sandbox(t);
  journal.rememberConcerns([{ text: 'something' }], 1_000);
  entry(1_000);
  journal.noteContact(1_000);

  journal.forget();
  assert.equal(journal.journal().length, 0);
  assert.equal(journal.concerns().length, 0);
  assert.equal(journal.lastContactAt(), null);
});

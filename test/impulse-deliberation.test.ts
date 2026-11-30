import assert from 'node:assert/strict';
import test from 'node:test';
import type { ImpulseAction, ImpulseDeliberation } from '../src/api/impulse';
import { composeDeliberation, parseDecision } from '../src/main/impulse/deliberation';
import { emptyDrives } from '../src/main/impulse/drives';

const all: ImpulseAction[] = ['sleep', 'note', 'act', 'speak'];

const request = (): ImpulseDeliberation => ({
  at: 1_700_000_000_000,
  impulses: [
    { id: 'i1', kind: 'vitals', key: 'vitals.gpu.hot', summary: 'GPU is at 91°C', weight: 0.8, at: 1_700_000_000_000, detail: { celsius: 91 } },
  ],
  drives: emptyDrives(1_700_000_000_000),
  workingSet: [
    { id: 'c1', text: 'the Vulkan backend runs hotter than ROCm', weight: 0.6, createdAt: 0, updatedAt: 0, visits: 2, origin: 'vitals' },
  ],
  recent: [
    {
      id: 'e1',
      at: 1_700_000_000_000 - 600_000,
      impulses: [],
      drives: [],
      deliberated: true,
      action: 'note',
      reason: 'watched it for now',
      memory: null,
    },
  ],
  permitted: ['sleep', 'note'],
});

test('the prompt shows what woke it, what it carries, and what it may do', () => {
  const { system, user } = composeDeliberation(request());

  assert.match(system, /Doing nothing is the normal, correct answer/);
  assert.match(system, /Repeating yourself is the failure mode to avoid/);
  assert.match(user, /\[vitals\.gpu\.hot\] GPU is at 91°C \(celsius=91\) — weight 0\.80/);
  assert.match(user, /the Vulkan backend runs hotter than ROCm \(id c1, weight 0\.60, seen 2×\)/);
  assert.match(user, /10m ago: note — watched it for now/);
  assert.match(user, /Permitted actions: sleep, note/);
  // What it may not do is absent rather than listed and forbidden: an action it cannot see is one
  // it cannot spend a verdict asking for.
  assert.doesNotMatch(user, /Permitted actions:.*speak/);
});

test('an empty working set and journal say so rather than rendering nothing', () => {
  const { user } = composeDeliberation({ ...request(), workingSet: [], recent: [] });
  assert.match(user, /- nothing carried forward/);
  assert.match(user, /- nothing yet/);
});

test('a plain verdict parses, with its keys and concerns', () => {
  const { decision, intended } = parseDecision(
    JSON.stringify({
      action: 'note',
      reason: 'worth watching, not worth waking anyone',
      consumed: ['vitals.gpu.hot', ''],
      concerns: [{ text: 'GPU hits 91°C under sustained decode', weight: 0.7 }],
      resolved: ['c1'],
    }),
    all
  );

  assert.equal(intended, 'note');
  assert.equal(decision.action, 'note');
  assert.deepEqual(decision.consumed, ['vitals.gpu.hot']);
  assert.deepEqual(decision.concerns, [{ text: 'GPU hits 91°C under sustained decode', weight: 0.7 }]);
  assert.deepEqual(decision.resolved, ['c1']);
});

test('the decision is taken from the last balanced object, past any reasoning', () => {
  const reply = [
    '<think>',
    'Maybe I should {"action":"speak"} — no, nobody needs that at this hour.',
    'The shape is { "action": ..., "reason": ... } so I will write:',
    '</think>',
    'Here is my decision:',
    '```json',
    '{ "action": "sleep", "reason": "it is within normal range" }',
    '```',
  ].join('\n');

  const { decision } = parseDecision(reply, all);
  assert.equal(decision.action, 'sleep');
  assert.equal(decision.reason, 'it is within normal range');
});

test('a reply with no decision in it is sleep, not an error', () => {
  const { decision, intended } = parseDecision('I think everything looks fine, so nothing for now.', all);
  assert.equal(intended, 'sleep');
  assert.equal(decision.action, 'sleep');
  assert.match(decision.reason, /no decision/i);
});

test('an unknown action is sleep rather than a guess', () => {
  const { decision } = parseDecision('{"action":"panic","reason":"everything is on fire"}', all);
  assert.equal(decision.action, 'sleep');
});

test('a forbidden verdict is clamped down and says what it asked for', () => {
  const { decision, intended } = parseDecision(
    '{"action":"speak","reason":"the disk is nearly full","message":"your disk is nearly full"}',
    ['sleep', 'note']
  );

  assert.equal(intended, 'speak');
  assert.equal(decision.action, 'note');
  assert.match(decision.reason, /asked to speak; not permitted/);
});

test('a verdict is clamped to the nearest permitted action below it, not to sleep', () => {
  const { decision } = parseDecision(
    '{"action":"speak","reason":"found it","message":"hello"}',
    ['sleep', 'note', 'act']
  );
  assert.equal(decision.action, 'act', 'act sits below speak and is permitted');
});

test('with nothing permitted at all, everything becomes sleep', () => {
  const { decision } = parseDecision('{"action":"act","reason":"work to do","prompt":"go"}', []);
  assert.equal(decision.action, 'sleep');
});

test('act and speak carry only the fields their action uses', () => {
  const act = parseDecision(
    '{"action":"act","reason":"the failed run deserves a look","title":"Diagnose the failed build","prompt":"Read the carbon and say why it failed.","message":"ignored"}',
    all
  ).decision;
  assert.equal(act.title, 'Diagnose the failed build');
  assert.ok(act.prompt?.startsWith('Read the carbon'));
  assert.equal(act.message, undefined);

  const speak = parseDecision('{"action":"speak","reason":"worth knowing","message":"The nightly run failed.","prompt":"ignored"}', all).decision;
  assert.equal(speak.message, 'The nightly run failed.');
  assert.equal(speak.prompt, undefined);
});

test('an act with no title still has one', () => {
  const { decision } = parseDecision('{"action":"act","reason":"because","prompt":"do the thing"}', all);
  assert.equal(decision.title, 'Impulse work');
});

test('oversized and malformed fields are trimmed rather than rejected', () => {
  const { decision } = parseDecision(
    JSON.stringify({
      action: 'note',
      reason: 'x'.repeat(900),
      consumed: Array.from({ length: 40 }, (_, index) => `k.n${index}`),
      concerns: Array.from({ length: 20 }, (_, index) => ({ text: `c${index}`, weight: 9 })),
    }),
    all
  );

  assert.equal(decision.reason.length, 400);
  assert.equal(decision.consumed?.length, 16);
  assert.equal(decision.concerns?.length, 6);
  assert.ok(decision.concerns?.every((concern) => concern.weight === 1));
});

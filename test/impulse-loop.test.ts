import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_IMPULSE,
  type ImpulseDeliberation,
  type ImpulseMemoryHook,
  type ImpulseSettings,
} from '../src/api/impulse';
import type { ImpulseInput } from '../src/main/impulse/bus';
import { levelOf } from '../src/main/impulse/drives';
import * as journal from '../src/main/impulse/journal';
import { ImpulseLoop, type ImpulseActResult } from '../src/main/impulse/loop';
import { createImpulseLoop, DELIBERATION_MAX_TOKENS } from '../src/main/impulse/runtime';
import type { ChatRequest } from '../src/api/types';

/**
 * The loop under a fake clock.
 *
 * Every number the loop cares about is measured in minutes or hours, so a test that used the real
 * clock could only assert that one tick does something. These drive it across an afternoon.
 */
class Harness {
  now = 10_000_000_000;
  settings: ImpulseSettings = { ...DEFAULT_IMPULSE, enabled: true };
  inputs: ImpulseInput[] = [];
  replies: string[] = [];
  seen: ImpulseDeliberation[] = [];
  acted: { prompt?: string; title?: string }[] = [];
  spoke: string[] = [];
  actResult: ImpulseActResult = { taskId: 'task-1' };
  failDeliberation: string | null = null;
  failAct = false;
  failSpeak = false;
  memory: ImpulseMemoryHook | null = null;
  readonly loop: ImpulseLoop;

  constructor() {
    this.loop = new ImpulseLoop({
      settings: () => this.settings,
      now: () => this.now,
      sense: () => this.inputs,
      deliberate: async (request) => {
        this.seen.push(request);
        if (this.failDeliberation) throw new Error(this.failDeliberation);
        return { reply: this.replies.shift() ?? '{"action":"sleep","reason":"nothing to do"}', tokens: 120 };
      },
      act: async (decision) => {
        if (this.failAct) throw new Error('the queue exploded');
        this.acted.push({ prompt: decision.prompt, title: decision.title });
        return this.actResult;
      },
      speak: async (decision) => {
        if (this.failSpeak) throw new Error('no window to speak into');
        this.spoke.push(decision.message ?? '');
      },
      memory: () => this.memory,
      log: () => {},
    });
  }

  /** Advances past the deliberation floor so consecutive ticks are allowed to think. */
  advance(minutes: number): void {
    this.now += minutes * 60_000;
  }
}

const harness = (t: { after(fn: () => void): void }): Harness => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-impulse-loop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  journal.useConfigPath(join(root, 'impulse.json'));
  return new Harness();
};

const hot = (weight = 0.9): ImpulseInput => ({
  kind: 'vitals',
  key: 'vitals.gpu.hot',
  summary: 'GPU is at 94°C',
  weight,
});

test('an idle machine costs no inference at all', async (t) => {
  const bench = harness(t);

  for (let tick = 0; tick < 60; tick++) {
    bench.advance(1);
    assert.equal(await bench.loop.tick(), null);
  }

  assert.equal(bench.seen.length, 0, 'the gate never reached the model');
  assert.equal(journal.journal().length, 0, 'and a quiet hour wrote no journal entries');
  assert.equal(bench.loop.counters().quietTicks, 60);
  assert.match(bench.loop.state().lastGate ?? '', /nothing on the bus/i);
});

test('missing binding and busy foreground defer a gate call until an independently selected model is available', async (t) => {
  const bench = harness(t);
  const requests: ChatRequest[] = [];
  const resolved: string[][] = [];
  let busy = false;
  const loop = createImpulseLoop({
    settings: () => bench.settings,
    deferred: () => busy ? 'Waiting for inference to be idle.' : null,
    resolveProvider: (providerId, model) => {
      resolved.push([providerId, model]);
      return { providerId, model, maxOutputTokens: 1024, provider: {
        stream: async (request) => {
          requests.push(request);
          return { content: '{"action":"sleep","reason":"quiet"}', toolCalls: [] };
        },
      } };
    },
    vitals: () => null,
    tasks: () => [],
    queueTask: () => { throw new Error('unexpected task'); },
    agentExists: () => false,
    speak: async () => { throw new Error('unexpected notification'); },
    onChange: () => {},
  });
  loop.publish(hot());
  assert.equal(await loop.tick(), null);
  assert.match(loop.state().lastGate ?? '', /choose an impulse source and model/i);
  bench.settings = { ...bench.settings, gateProvider: 'dedicated', gateModel: 'small' };
  busy = true;
  assert.equal(await loop.tick(), null);
  assert.deepEqual(resolved, []);
  busy = false;
  assert.equal((await loop.tick())?.action, 'sleep');
  assert.deepEqual(resolved, [['dedicated', 'small']]);
  assert.equal(requests[0].maxTokens, DELIBERATION_MAX_TOKENS);
  assert.equal(requests[0].thinkingLevel, 'off');
  assert.equal(requests[0].useTools, false);
});

test('disabling and forgetting drop an unfinished gate verdict even if its provider ignores cancellation', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, maySpeak: true };
  let signal: AbortSignal | undefined;
  let spoken = 0;
  let signalStarted!: () => void;
  let resolveReply!: (value: { reply: string }) => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const reply = new Promise<{ reply: string }>((resolve) => { resolveReply = resolve; });
  const loop = new ImpulseLoop({
    settings: () => bench.settings,
    now: () => bench.now,
    sense: () => [hot()],
    deliberate: (_request, cancellation) => {
      signal = cancellation;
      signalStarted();
      return reply;
    },
    act: async () => ({ taskId: null }),
    speak: async () => { spoken++; },
  });
  const beat = loop.tick();
  await started;
  bench.settings = { ...bench.settings, enabled: false, maySpeak: false };
  loop.reconcile();
  journal.forget();
  assert.equal(signal?.aborted, true);
  resolveReply({ reply: '{"action":"speak","reason":"out of date","message":"do not deliver"}' });
  assert.equal(await beat, null);
  assert.equal(spoken, 0);
  assert.deepEqual(journal.journal(), []);
});

test('one contact write stores the timestamp and company drive, while disabled contact writes nothing', (t) => {
  const bench = harness(t);
  let writes = 0;
  journal.onChange(() => { writes++; });
  t.after(() => journal.onChange(() => {}));
  bench.settings = { ...bench.settings, enabled: false };
  bench.loop.noteContact(bench.now);
  assert.equal(writes, 0);
  assert.equal(journal.lastContactAt(), null);
  bench.settings = { ...bench.settings, enabled: true };
  bench.loop.noteContact(bench.now);
  assert.equal(writes, 1);
  assert.equal(journal.lastContactAt(), bench.now);
  assert.equal(journal.drives().find((drive) => drive.id === 'company')?.updatedAt, bench.now);
});

test('a real signal reaches the model, and the verdict is journalled with its reason', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  bench.replies = ['{"action":"note","reason":"watching it","consumed":["vitals.gpu.hot"],"concerns":[{"text":"GPU runs hot under decode","weight":0.7}]}'];

  const entry = await bench.loop.tick();
  assert.ok(entry);
  assert.equal(entry.action, 'note');
  assert.equal(entry.deliberated, true);
  assert.equal(entry.reason, 'watching it');
  assert.equal(entry.tokens, 120);
  assert.deepEqual(entry.impulses, [{ key: 'vitals.gpu.hot', summary: 'GPU is at 94°C', weight: 0.9 }]);
  assert.equal(journal.concerns()[0].text, 'GPU runs hot under decode');
});

test('a condition that persists is reconsidered once, not every minute', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  bench.replies = ['{"action":"note","reason":"first look","consumed":["vitals.gpu.hot"]}'];

  await bench.loop.tick();
  assert.equal(bench.seen.length, 1);

  // The GPU is still hot for the next twenty minutes. The refractory period on the consumed key,
  // not the gate's salience, is what keeps this quiet — which is why the producer may keep
  // publishing the same reading without the loop becoming obsessed with it.
  bench.replies = ['{"action":"note","reason":"second look","consumed":["vitals.gpu.hot"]}'];
  for (let minute = 0; minute < 20; minute++) {
    bench.advance(1);
    await bench.loop.tick();
  }
  // One more, when the refractory period lapses ten minutes in — not one per tick.
  assert.equal(bench.seen.length, 2, 'two deliberations in twenty minutes, not twenty');
  assert.equal(journal.journal().length, 2);
});

test('interest in an unchanging condition the loop never settles decays geometrically', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  // A model that decides to do nothing and names nothing as consumed — which costs it nothing,
  // and is what the first run of these tests actually produced. The refractory period cannot
  // engage on a key no verdict mentions, so the bus has to take the decision itself: considered
  // twice, silenced, and each silence twice as long as the last.
  bench.replies = [];

  const perHour: number[] = [];
  for (let hour = 0; hour < 3; hour++) {
    const before = bench.seen.length;
    for (let tick = 0; tick < 30; tick++) {
      bench.advance(2);
      await bench.loop.tick();
    }
    perHour.push(bench.seen.length - before);
  }

  assert.equal(perHour[0], 6, 'six looks in the first hour, not thirty');
  assert.ok(perHour[1] < perHour[0], `interest fell: ${perHour.join(' then ')}`);
  assert.ok(perHour[2] <= perHour[1], `and kept falling: ${perHour.join(' then ')}`);
  // Nowhere near the budget, which is the point: a loop that spent its hour on one unchanging
  // fact would have nothing left for the thing that mattered.
  assert.ok(
    perHour.reduce((total, count) => total + count, 0) < DEFAULT_IMPULSE.budget.deliberationsPerHour,
    'three hours of a stuck condition costs less than one hour of budget'
  );
});

test('the hourly budget holds, and spending it reports why', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, budget: { deliberationsPerHour: 3, actsPerHour: 0, speechPerHour: 0 } };

  // A fresh impulse each time, so nothing here is suppressed by a refractory period or novelty.
  for (let round = 0; round < 8; round++) {
    bench.inputs = [{ ...hot(), key: `vitals.gpu.n${round}`, summary: `GPU reading ${round}` }];
    bench.replies = [`{"action":"note","reason":"round ${round}","consumed":["vitals.gpu.n${round}"]}`];
    bench.advance(2);
    await bench.loop.tick();
  }

  assert.equal(bench.seen.length, 3, 'three deliberations in the hour and no more');
  assert.match(bench.loop.state().lastGate ?? '', /budget spent \(3\/3\)/);

  // An hour later the window has rolled and it may think again.
  bench.advance(60);
  bench.inputs = [{ ...hot(), key: 'vitals.gpu.later', summary: 'GPU reading later' }];
  bench.replies = ['{"action":"sleep","reason":"fine now"}'];
  await bench.loop.tick();
  assert.equal(bench.seen.length, 4);
});

test('two deliberations cannot happen inside the period floor however loud it gets', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  bench.replies = ['{"action":"sleep","reason":"not yet"}'];
  await bench.loop.tick();

  bench.advance(1);
  bench.inputs = [{ ...hot(), key: 'vitals.disk.root', summary: '/ is 99% full', weight: 1 }];
  await bench.loop.tick();

  assert.equal(bench.seen.length, 1);
  assert.match(bench.loop.state().lastGate ?? '', /too soon/i);
});

test('a loop that may only note cannot act or speak, and the refusal is on the record', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  bench.replies = ['{"action":"speak","reason":"they should know","message":"your GPU is at 94C","consumed":["vitals.gpu.hot"]}'];

  const entry = await bench.loop.tick();
  assert.equal(entry?.action, 'note');
  assert.equal(entry?.intended, 'speak');
  assert.match(entry?.reason ?? '', /asked to speak; not permitted/);
  assert.deepEqual(bench.spoke, []);
  assert.deepEqual(bench.seen[0].permitted, ['sleep', 'note']);
});

test('with permission it acts, and the queued task id lands on the entry', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, mayAct: true, actAgentId: 'maintainer' };
  bench.inputs = [{ kind: 'task', key: 'task.failed.abc', summary: 'The nightly build failed', weight: 0.9 }];
  bench.replies = ['{"action":"act","reason":"worth diagnosing","title":"Diagnose nightly","prompt":"Read the carbon and report why it failed.","consumed":["task.failed.abc"]}'];

  const entry = await bench.loop.tick();
  assert.equal(entry?.action, 'act');
  assert.equal(entry?.taskId, 'task-1');
  assert.equal(bench.acted.length, 1);
  assert.equal(bench.acted[0].title, 'Diagnose nightly');
});

test('a queue that refuses the work downgrades the verdict to a note', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, mayAct: true };
  bench.actResult = { taskId: null, refused: 'no agent named maintainer' };
  bench.inputs = [{ kind: 'task', key: 'task.failed.abc', summary: 'The nightly build failed', weight: 0.9 }];
  bench.replies = ['{"action":"act","reason":"worth diagnosing","prompt":"look at it","consumed":["task.failed.abc"]}'];

  const entry = await bench.loop.tick();
  assert.equal(entry?.action, 'note');
  assert.match(entry?.reason ?? '', /not dispatched: no agent named maintainer/);
});

test('an act with no prompt, and a speak with nothing to say, become notes', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, mayAct: true, maySpeak: true };
  bench.inputs = [hot()];
  bench.replies = ['{"action":"act","reason":"something should be done","consumed":["vitals.gpu.hot"]}'];
  let entry = await bench.loop.tick();
  assert.equal(entry?.action, 'note');
  assert.match(entry?.reason ?? '', /no task given/);
  assert.equal(bench.acted.length, 0);

  bench.advance(20);
  bench.inputs = [{ ...hot(), key: 'vitals.disk.root', summary: '/ is 99% full' }];
  bench.replies = ['{"action":"speak","reason":"they should know","consumed":["vitals.disk.root"]}'];
  entry = await bench.loop.tick();
  assert.equal(entry?.action, 'note');
  assert.match(entry?.reason ?? '', /nothing to say/);
  assert.deepEqual(bench.spoke, []);
});

test('speaking satiates company and tires the loop more than thinking does', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, maySpeak: true };
  journal.noteContact(bench.now - 3 * 24 * 60 * 60_000);
  bench.inputs = [{ kind: 'clock', key: 'clock.silence.days', summary: 'Nobody has said anything for days', weight: 0.9 }];
  bench.replies = ['{"action":"speak","reason":"checking in","message":"Still here when you need me.","consumed":["clock.silence.days"]}'];

  const entry = await bench.loop.tick();
  assert.equal(entry?.action, 'speak');
  assert.deepEqual(bench.spoke, ['Still here when you need me.']);

  const drives = journal.drives();
  assert.ok(levelOf(drives, 'company') < 0.1, 'company is almost entirely satiated by having spoken');
  assert.ok(levelOf(drives, 'rest') > 0.5, 'and the loop is markedly more tired than a thought alone');
});

test('a failing model is journalled, charged for, and does not become a hot loop', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  bench.failDeliberation = 'beholdd is still loading';

  const entry = await bench.loop.tick();
  assert.equal(entry?.action, 'sleep');
  assert.equal(entry?.deliberated, true, 'the slot was occupied, so the attempt is on the record');
  assert.match(entry?.reason ?? '', /Deliberation failed: beholdd is still loading/);
  assert.equal(bench.loop.state().error, 'beholdd is still loading');
  assert.ok(levelOf(journal.drives(), 'rest') > 0, 'charged for the attempt, not the outcome');

  // The next minute is refused by the period floor, so a model that fails instantly cannot be
  // retried in a tight loop.
  bench.advance(1);
  await bench.loop.tick();
  assert.equal(bench.seen.length, 1);
});

test('a tick survives producers that throw, and uses what the others said', async (t) => {
  const bench = harness(t);
  const working = new ImpulseLoop({
    settings: () => bench.settings,
    now: () => bench.now,
    sense: () => {
      throw new Error('procfs is gone');
    },
    deliberate: async () => ({ reply: '{"action":"sleep","reason":"nothing"}' }),
    act: async () => ({ taskId: null }),
    speak: async () => {},
    log: () => {},
  });

  assert.equal(await working.tick(), null, 'no producers means nothing on the bus');
  assert.equal(working.state().error, null, 'and a broken sensor is not an error state');
});

test('a malformed impulse from one producer does not stop the others landing', async (t) => {
  const bench = harness(t);
  bench.inputs = [{ kind: 'vitals', key: 'no dots here', summary: 'bad', weight: 1 }, hot()];
  bench.replies = ['{"action":"sleep","reason":"seen it","consumed":["vitals.gpu.hot"]}'];

  const entry = await bench.loop.tick();
  assert.equal(entry?.impulses.length, 1);
  assert.equal(entry?.impulses[0].key, 'vitals.gpu.hot');
});

test('an external impulse is the API door, and lands on the next tick', async (t) => {
  const bench = harness(t);
  assert.equal(bench.loop.publish({ kind: 'external', key: 'external.build.done', summary: 'The build finished', weight: 0.8 }), true);
  assert.equal(bench.loop.publish({ kind: 'external', key: 'external.build.done', summary: 'The build finished', weight: 0.8 }), true, 'a restatement is not an error');

  bench.replies = ['{"action":"sleep","reason":"nothing needed","consumed":["external.build.done"]}'];
  const entry = await bench.loop.tick();
  assert.equal(entry?.impulses[0].key, 'external.build.done');

  // Consumed, so a caller that keeps posting the same thing is heard once.
  assert.equal(bench.loop.publish({ kind: 'external', key: 'external.build.done', summary: 'The build finished', weight: 0.8 }), false);
});

test('the person speaking satiates company directly', async (t) => {
  const bench = harness(t);
  journal.noteContact(bench.now - 3 * 24 * 60 * 60_000);
  bench.inputs = [{ kind: 'clock', key: 'clock.silence.days', summary: 'Nobody has spoken for days', weight: 0.9 }];
  bench.replies = ['{"action":"sleep","reason":"they are busy"}'];
  await bench.loop.tick();
  assert.ok(levelOf(journal.drives(), 'company') > 0.5);

  bench.loop.noteContact(bench.now);
  assert.ok(levelOf(journal.drives(), 'company') < 0.1);
  assert.equal(journal.lastContactAt(), bench.now);
});

test('a memory hook is offered every entry and its reference is attached', async (t) => {
  const bench = harness(t);
  const written: string[] = [];
  bench.memory = {
    store: 'pensieve',
    write: async (entry) => {
      written.push(entry.reason);
      return `row-${written.length}`;
    },
    recall: async () => [
      { id: 'r1', text: 'recalled: this happened in September too', weight: 0.5, createdAt: 0, updatedAt: 0, visits: 1, origin: 'vitals' },
    ],
  };
  bench.inputs = [hot()];
  bench.replies = ['{"action":"note","reason":"noted","consumed":["vitals.gpu.hot"]}'];

  const entry = await bench.loop.tick();
  // The recall joined the deliberation's working set without being written into the local one.
  assert.ok(bench.seen[0].workingSet.some((concern) => concern.text.startsWith('recalled:')));
  assert.ok(!journal.concerns().some((concern) => concern.text.startsWith('recalled:')));

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(written, ['noted']);
  assert.deepEqual(journal.journal()[0].memory, { store: 'pensieve', ref: 'row-1' });
  assert.ok(entry);
});

test('a memory store that fails does not disturb the loop', async (t) => {
  const bench = harness(t);
  bench.memory = {
    store: 'pensieve',
    write: async () => {
      throw new Error('the store is down');
    },
    recall: async () => {
      throw new Error('the store is down');
    },
  };
  bench.inputs = [hot()];
  bench.replies = ['{"action":"note","reason":"noted anyway","consumed":["vitals.gpu.hot"]}'];

  const entry = await bench.loop.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(entry?.reason, 'noted anyway');
  assert.equal(journal.journal()[0].memory, null);
  assert.equal(bench.loop.state().error, null);
});

test('a disabled loop does not tick, and will not start', async (t) => {
  const bench = harness(t);
  bench.settings = { ...bench.settings, enabled: false };
  bench.inputs = [hot()];

  assert.equal(await bench.loop.tick(), null);
  bench.loop.start();
  assert.equal(bench.loop.state().running, false);
  assert.equal(bench.seen.length, 0);
});

test('reconciling starts, re-periods and stops the heartbeat', (t) => {
  const bench = harness(t);
  bench.loop.reconcile();
  assert.equal(bench.loop.state().running, true);
  assert.equal(bench.loop.state().nextTickAt, bench.now + DEFAULT_IMPULSE.tickSeconds * 1000);

  bench.settings = { ...bench.settings, tickSeconds: 300 };
  bench.loop.reconcile();
  assert.equal(bench.loop.state().nextTickAt, bench.now + 300_000);

  bench.settings = { ...bench.settings, enabled: false };
  bench.loop.reconcile();
  assert.equal(bench.loop.state().running, false);
  assert.equal(bench.loop.state().nextTickAt, null);
});

test('state reports the drives, the bus and the hour the panel needs', async (t) => {
  const bench = harness(t);
  bench.inputs = [hot()];
  bench.replies = ['{"action":"note","reason":"noted","consumed":[]}'];
  await bench.loop.tick();

  const state = bench.loop.state();
  assert.equal(state.enabled, true);
  assert.equal(state.lastTickAt, bench.now);
  assert.equal(state.lastDeliberationAt, bench.now);
  assert.equal(state.spend.deliberations, 1);
  // Not consumed, so it is still on the bus and visible in the panel.
  assert.deepEqual(state.pending.map((row) => row.key), ['vitals.gpu.hot']);
  assert.equal(state.drives.length, 5);
});

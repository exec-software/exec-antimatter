import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  type Notice, about, clear, flashingFor, homeless, interrupts, levelFor, live, raise, recalling,
  staging, subdued,
} from '../lambda/core/attention';

const at = 1000;
const notice = (over: Partial<Notice> = {}): Notice => ({
  key: 'k', level: 'notice', message: 'something', at, ...over,
});

test('a card shows the loudest thing said about it', () => {
  const notices = [
    notice({ key: 'a', subject: 'm1', level: 'notice' }),
    notice({ key: 'b', subject: 'm1', level: 'alert' }),
  ];
  assert.equal(levelFor(notices, 'm1', at), 'alert');
});

test('a card with nothing said about it is calm', () => {
  assert.equal(levelFor([notice({ subject: 'other' })], 'm1', at), 'calm');
  assert.equal(levelFor([], 'm1', at), 'calm');
});

test('an expired notice no longer colours its card', () => {
  const notices = [notice({ subject: 'm1', level: 'alert', until: at + 10 })];
  assert.equal(levelFor(notices, 'm1', at), 'alert');
  assert.equal(levelFor(notices, 'm1', at + 20), 'calm');
});

test('the same condition said twice is one notice, not two', () => {
  let notices: Notice[] = [];
  notices = raise(notices, notice({ key: 'scan', message: 'first' }));
  notices = raise(notices, notice({ key: 'scan', message: 'second' }));
  assert.equal(notices.length, 1);
  assert.equal(notices[0].message, 'second');
});

test('flashing is asked for separately from how bad it is', () => {
  const loud = [notice({ subject: 'm1', level: 'alert' })];
  assert.equal(flashingFor(loud, 'm1', at), false, 'alert alone does not pulse');
  const pulsing = [notice({ subject: 'm1', level: 'notice', escalate: 'flash' })];
  assert.equal(flashingFor(pulsing, 'm1', at), true, 'a mere notice may pulse if it asks');
});

test('a notice about nothing on the page goes to the corner', () => {
  const notices = [notice({ key: 'a' }), notice({ key: 'b', subject: 'm1' })];
  const found = homeless(notices, new Set(['m1']), at);
  assert.deepEqual(found.map((one) => one.key), ['a']);
});

test('closing a card promotes its notice rather than silencing it', () => {
  const notices = [notice({ key: 'scan', subject: 'm1', level: 'alert' })];
  assert.equal(homeless(notices, new Set(['m1']), at).length, 0);
  // The card is gone; the condition is not.
  assert.deepEqual(homeless(notices, new Set(), at).map((one) => one.key), ['scan']);
});

test('expired notices are dropped and clearing is by key', () => {
  const notices = [notice({ key: 'a', until: at + 5 }), notice({ key: 'b' })];
  assert.deepEqual(live(notices, at + 10).map((one) => one.key), ['b']);
  assert.deepEqual(clear(notices, 'a').map((one) => one.key), ['b']);
});

test('a card can be asked what is being said about it', () => {
  const notices = [
    notice({ key: 'a', subject: 'm1', message: 'one' }),
    notice({ key: 'b', subject: 'm2', message: 'two' }),
    notice({ key: 'c', subject: 'm1', message: 'three', until: at - 1 }),
  ];
  const found = about(notices, 'm1', at);
  assert.deepEqual(found.map((one) => one.message), ['one']);
});

test('a notice asking for the desktop is the one the surface acts on', () => {
  const notices = [
    notice({ key: 'a', escalate: 'flash' }),
    notice({ key: 'b', escalate: 'recall' }),
  ];
  assert.equal(recalling(notices, at)?.key, 'b');
});

test('an expired recall has stopped asking', () => {
  /*
    The whole return path hangs off this. A notice with `until` ends its own interruption by
    expiring, so a selector that kept reporting a dead notice would strand the person on their
    desktop with no way back but the home key.
  */
  const notices = [notice({ key: 'b', escalate: 'recall', until: at - 1 })];
  assert.equal(recalling(notices, at), undefined);
});

test('nothing is recalling when nothing asked', () => {
  assert.equal(recalling([notice({ escalate: 'flash' }), notice({ key: 'z' })], at), undefined);
});

test('a notice asking to be staged must say what about', () => {
  // Staging needs a card to stage. One without a subject names nothing to put full screen.
  assert.equal(staging([notice({ escalate: 'stage' })], at), undefined);
  assert.equal(staging([notice({ escalate: 'stage', subject: 'm1' })], at)?.subject, 'm1');
});

test('only the escalations that move the view count as interrupting', () => {
  assert.equal(interrupts(undefined), false);
  assert.equal(interrupts('quiet'), false);
  assert.equal(interrupts('flash'), false);
  assert.equal(interrupts('stage'), true);
  assert.equal(interrupts('recall'), true);
});

test('a notice turned down keeps everything but the part that moved the view', () => {
  const asked = notice({ key: 'scan', level: 'alert', message: 'found something', escalate: 'recall' });
  const given = subdued(asked);
  assert.equal(given.escalate, 'flash');
  // The news is the point. Turning down the escalation must not turn down the notice.
  assert.equal(given.message, 'found something');
  assert.equal(given.level, 'alert');
  assert.equal(given.key, 'scan');
});

test('a notice that was not interrupting is left exactly alone', () => {
  const asked = notice({ escalate: 'flash' });
  assert.equal(subdued(asked), asked);
});

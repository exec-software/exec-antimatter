import assert from 'node:assert/strict';
import test from 'node:test';
import { appendThreadDeltas, createStreamDeltas, type StreamDelta } from '../renderer/src/lib/streamDeltas';
import type { Thread } from '../renderer/src/types';

const thread = (id: string, replyId: string): Thread => ({
  id,
  title: id,
  projectId: 'inbox',
  createdAt: 1,
  messages: [
    { id: `${id}-question`, role: 'user', content: 'Question' },
    { id: replyId, role: 'assistant', content: '', meta: { createdAt: 1 } },
  ],
});

function fixture(publish: (deltas: ReadonlyMap<string, StreamDelta>) => void) {
  let next = 0;
  const timers = new Map<number, () => void>();
  const buffer = createStreamDeltas(publish, {
    set(callback) {
      timers.set(++next, callback);
      return next;
    },
    clear(timer) { timers.delete(timer); },
  });
  return { timers, buffer, runTimer: () => timers.values().next().value?.() };
}

test('an interleaved burst schedules one publish and preserves chunk timestamps and transcript order', () => {
  const base = [thread('local', 'local-answer'), thread('remote', 'remote-answer'), thread('other', 'other-answer')];
  const published: Array<ReadonlyMap<string, StreamDelta>> = [];
  const { buffer, timers, runTimer } = fixture((deltas) => published.push(deltas));

  for (let index = 0; index < 200; index++) {
    buffer.append('local-answer', 'x', 1000 + index, 'local', false);
    buffer.append('remote-answer', 'y', 1000 + index, 'remote', true);
  }
  assert.equal(timers.size, 1);
  assert.equal(published.length, 0);
  const checkpoint = appendThreadDeltas(base, buffer.read());
  assert.equal(checkpoint[0].messages[1].content, 'x'.repeat(200), 'checkpoints see fragments before the render');
  assert.equal(base[0].messages[1].content, '', 'checkpointing does not mutate the rendered snapshot');

  runTimer();
  assert.equal(timers.size, 0);
  assert.equal(published.length, 1);
  const sent = published[0];
  assert.deepEqual(sent.get('local-answer'), {
    id: 'local-answer', threadId: 'local', content: 'x'.repeat(200), firstAt: 1000, lastAt: 1199,
    chunks: 200, chars: 200,
  });
  assert.equal(sent.get('remote-answer')?.chars, 200, 'remote fragments still contribute to statistics');
  assert.equal(sent.get('remote-answer')?.content, undefined, 'only the authoritative snapshot may change remote text');
  const rendered = appendThreadDeltas(base, sent);
  assert.deepEqual(rendered, checkpoint);
  assert.equal(rendered[0].messages[1].meta?.firstTokenAt, 1000);
  assert.equal(rendered[0].messages[1].meta?.chunks, 200);
  assert.equal(rendered[1], base[1]);
  assert.equal(rendered[2], base[2]);
});

test('draining before a tool anchor or completion leaves other runs queued', () => {
  let state = [thread('first', 'first-answer'), thread('second', 'second-answer')];
  const { buffer, timers, runTimer } = fixture((deltas) => { state = appendThreadDeltas(state, deltas); });
  buffer.append('first-answer', 'Before ', 1, 'first', false);
  buffer.append('second-answer', 'Elsewhere', 2, 'second', false);

  buffer.flush('first-answer');
  const anchor = state[0].messages[1].content.length;
  assert.equal(anchor, 7);
  assert.equal(state[1].messages[1].content, '');
  assert.equal(timers.size, 1);
  buffer.append('first-answer', 'after', 3, 'first', false);
  buffer.flush('first-answer');
  runTimer();
  assert.equal(state[0].messages[1].content, 'Before after');
  assert.equal(state[0].messages[1].content.slice(anchor), 'after');
  assert.equal(state[0].messages[1].meta?.firstTokenAt, 1);
  assert.equal(state[1].messages[1].content, 'Elsewhere');
});

test('late subagent replies target their original message and unknown frames make no changes', () => {
  const base = [thread('first', 'first-answer'), thread('second', 'second-answer')];
  base[0].messages.push({ id: 'another-answer', role: 'assistant', content: 'Later reply' });
  let state = base;
  const { buffer, runTimer, timers } = fixture((deltas) => { state = appendThreadDeltas(state, deltas); });
  buffer.append('unknown', 'Ignored', 1, null, false);
  runTimer();
  assert.equal(state, base);

  buffer.append('first-answer', 'From a subagent', 2, null, false);
  runTimer();
  assert.equal(state[0].messages[1].content, 'From a subagent');
  assert.equal(state[0].messages[2], base[0].messages[2]);
  assert.equal(state[1], base[1]);
  buffer.append('first-answer', 'Unsaved', 3, null, false);
  buffer.cancel();
  assert.equal(timers.size, 0);
  assert.equal(buffer.read().size, 0);
});

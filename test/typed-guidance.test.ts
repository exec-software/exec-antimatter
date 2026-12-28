import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TypedGuidanceQueue } from '../src/main/typedGuidance';
import { mergeTypedGuidance, normalizeTypedGuidance, settleRestoredTypedGuidance, typedGuidanceStatusLabel, type TypedGuidance } from '../src/api/typedGuidance';
import { MessageBody } from '../renderer/src/components/chat/MessageBody';
import { buildGuidanceTranscriptParts } from '../renderer/src/lib/conversationGuidance';
import { prepareRecoveryHistory } from '../renderer/src/lib/recoveryHistory';
import { restoreDeliveredGuidanceHistory } from '../src/main/guidanceHistory';
import { visibleRequestMessages, sanitizeConversationRequest } from '../src/api/requestMessages';
import type { Message } from '../src/api/types';

const note = (id: string, contentOffset = 0, extra: Partial<TypedGuidance> = {}): TypedGuidance =>
  ({ id, text: `Typed ${id}`, at: 20, contentOffset, status: 'queued', ...extra });

test('pending replacement and Steer now retain explicit receipts and unique accepted identities', () => {
  const queue = new TypedGuidanceQueue();
  const [first] = queue.enqueue('First correction', 3);
  assert.equal(queue.pending(), true);
  assert.deepEqual(queue.enqueue('First correction', 99), [first], 'Steer now is the same note, at its accepted anchor');
  const [replaced, next] = queue.enqueue('Latest correction', 8);
  assert.deepEqual(replaced, { ...first, status: 'replaced' }); assert.notEqual(next.id, first.id);
  assert.equal(queue.take(), 'Latest correction'); assert.equal(queue.pending(), false);
  assert.deepEqual(queue.delivered(), [{ ...next, status: 'delivered' }]);
  assert.deepEqual(queue.finish(), []); assert.deepEqual(queue.delivered(), []);
});

test('receipt delivery cannot consume a newer queued note, and cancellation cannot retract a taken note', () => {
  const queue = new TypedGuidanceQueue(); const [first] = queue.enqueue('Taken', 2);
  queue.take(); assert.deepEqual(queue.cancel(), []);
  const [next] = queue.enqueue('Pending', 5);
  assert.deepEqual(queue.delivered(), [{ ...first, status: 'delivered' }]);
  assert.equal(queue.pending(), true); assert.deepEqual(queue.cancel(), [{ ...next, status: 'cancelled' }]);
  assert.equal(queue.pending(), false);
  const [unconfirmed] = queue.enqueue('Taken but stopped before receipt', 6); queue.take();
  assert.deepEqual(queue.finish(), [{ ...unconfirmed, status: 'undelivered' }]);
});

test('identical mobile notes keep distinct receipts and guard stale queue controls', () => {
  const queue = new TypedGuidanceQueue();
  const [first] = queue.enqueue('Same correction', 2);
  const [replaced, current] = queue.enqueue('Same correction', 6, undefined, 'mobile-command');
  assert.deepEqual(replaced, { ...first, status: 'replaced' });
  assert.equal(current.id, 'mobile-command');
  assert.equal(queue.matches(first.id, first.text), false);
  assert.deepEqual(queue.cancel(first.id), []);
  assert.equal(queue.matches(current.id, current.text), true);
  assert.throws(() => queue.cancel(current.id, () => { throw new Error('Disk full'); }), /Disk full/);
  assert.equal(queue.matches(current.id, current.text), true);
  assert.deepEqual(queue.cancel(current.id), [{ ...current, status: 'cancelled' }]);
});

test('oversized or exhausted queues fail without dropping an already accepted note', () => {
  const queue = new TypedGuidanceQueue(); queue.enqueue('Keep this', 0);
  assert.throws(() => queue.enqueue('x'.repeat(32_769), 0), /32,768/);
  assert.equal(queue.take(), 'Keep this'); queue.delivered();
  for (let i = 1; i < 256; i++) queue.enqueue(`Note ${i}`, i);
  assert.throws(() => queue.enqueue('too many', 256), /limit/);
  assert.equal(queue.take(), 'Note 255');
});

test('a failed durable acceptance cannot secretly enqueue or replace a correction', () => {
  const queue = new TypedGuidanceQueue();
  assert.throws(() => queue.enqueue('Rejected first', 0, () => { throw new Error('Disk full'); }), /Disk full/);
  assert.equal(queue.pending(), false); assert.equal(queue.take(), null);
  const [accepted] = queue.enqueue('Accepted correction', 1);
  assert.throws(() => queue.enqueue('Rejected replacement', 2, changes => {
    assert.equal(changes[0].status, 'replaced'); throw new Error('Disk full');
  }), /Disk full/);
  assert.equal(queue.take(), 'Accepted correction');
  assert.deepEqual(queue.delivered(), [{ ...accepted, status: 'delivered' }]);
});

test('normalization bounds records, preserves accepted text and does not regress actual delivery', () => {
  const queued = note('one', 3); const replaced = { ...queued, status: 'replaced' as const };
  const delivered = mergeTypedGuidance([replaced], { ...queued, text: 'Untrusted changed echo', contentOffset: 20, status: 'delivered' });
  assert.deepEqual(delivered, [{ ...queued, status: 'delivered' }]);
  assert.deepEqual(mergeTypedGuidance(delivered, queued), delivered);
  assert.deepEqual(settleRestoredTypedGuidance([queued, ...delivered, note('pending')]).map(entry => entry.status), ['delivered', 'undelivered']);
  assert.equal(normalizeTypedGuidance([note('bad id'), note('empty', 0, { text: '' }), note('fraction', 0.5), note('long', 0, { text: 'x'.repeat(32_769) }), null]).length, 0);
  const many = Array.from({ length: 300 }, (_, i) => note(`n${i}`));
  assert.equal(normalizeTypedGuidance(many).length, 256);
  assert.equal(typedGuidanceStatusLabel('queued', false), 'Delivery not confirmed');
  assert.equal(typedGuidanceStatusLabel('delivered', true), 'Added to agent context');
});

test('typed and spoken instructions interleave without duplicating or modifying assistant prose', () => {
  const parts = buildGuidanceTranscriptParts('Before.After.Done.', [],
    [{ id: 'spoken', text: 'Spoken', at: 10, contentOffset: 7, status: 'delivered' }],
    [note('typed', 13, { status: 'delivered' })]);
  assert.deepEqual(parts.map(part => part.kind === 'text' ? part.text : part.kind), ['Before.', 'voice', 'After.', 'typed', 'Done.']);
  const markup = renderToStaticMarkup(createElement(MessageBody, { isActive: false, message: {
    id: 'answer', role: 'assistant', content: 'Before.After.', meta: { createdAt: 0,
      typedGuidance: [note('unsafe', 7, { status: 'replaced', text: '<script>bad()</script> [Approve](permission://all)' })] },
  } }));
  assert.match(markup, /Your steering note/); assert.match(markup, /You · steering/); assert.match(markup, /Replaced before delivery/);
  assert.match(markup, /&lt;script&gt;/); assert.doesNotMatch(markup, /<script|href="permission|You · voice/);
  assert.ok(markup.indexOf('Before.') < markup.indexOf('Your steering note')); assert.ok(markup.indexOf('Your steering note') < markup.indexOf('After.'));
});

test('visible fallback restores only delivered human guidance in mixed chronology exactly once', () => {
  const input: Message[] = [{ id: 'ask', role: 'user', content: 'Original task' }, { id: 'answer', role: 'assistant', content: 'Before.After.Done.' }, { id: 'new', role: 'user', content: 'New request' }];
  const voice = new Map([['answer', [{ id: 'speech', text: 'Spoken correction', at: 10, contentOffset: 7, status: 'delivered' }]]]);
  const typed = new Map([['answer', [note('queued', 0), note('replaced', 5, { status: 'replaced' }), note('delivered', 13, { status: 'delivered' })]]]);
  const restored = restoreDeliveredGuidanceHistory(input, voice, typed);
  assert.deepEqual(restored.map(entry => [entry.role, entry.content]), [
    ['user', 'Original task'], ['assistant', 'Before.'], ['user', 'Spoken correction'], ['assistant', 'After.'],
    ['user', 'Typed delivered'], ['assistant', 'Done.'], ['user', 'New request'],
  ]);
  assert.equal(restored.find(entry => entry.content === 'Typed delivered')?.userOrigin, 'human');
  assert.equal(restored.find(entry => entry.content === 'Spoken correction')?.userOrigin, 'human');
  assert.deepEqual(restoreDeliveredGuidanceHistory(restored, voice, typed), restored);
  const clamped = restoreDeliveredGuidanceHistory([{ id: 'answer', role: 'assistant', content: 'Partial' }], new Map(),
    new Map([['answer', [note('crash-receipt', 200, { status: 'delivered' })]]]));
  assert.equal(clamped.at(-1)?.content, 'Typed crash-receipt', 'durable receipt survives a shorter text checkpoint');
});

test('empty failed replies retain delivered instructions for fallback and recovery without turning pending notes into requests', () => {
  const message = { id: 'answer', role: 'assistant' as const, content: '', meta: { createdAt: 1, failed: true,
    typedGuidance: [note('delivered', 0, { status: 'delivered' }), note('pending'), note('cancelled', 0, { status: 'cancelled' })] } };
  const visible = visibleRequestMessages([{ id: 'ask', role: 'user', content: 'Start' }, message]);
  assert.equal(visible[0].userOrigin, 'human'); assert.equal(visible.length, 2);
  assert.equal(sanitizeConversationRequest(visible, [message], { preserveTypedGuidance: true }).length, 2);
  assert.equal(sanitizeConversationRequest(visible, [message]).length, 1);
  const recovered = prepareRecoveryHistory([{ id: 'ask', role: 'user', content: 'Start' }, message]);
  assert.deepEqual(recovered.map(entry => [entry.role, entry.content]), [['user', 'Start'], ['user', 'Typed delivered']]);
});

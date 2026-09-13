import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from '../src/api/types';
import { clear, remember, resume } from '../src/main/transcripts';

const expanded: Message[] = [
  { id: 'grounding', role: 'system', content: 'grounded' },
  { id: 'user-1', role: 'user', content: 'inspect it' },
  {
    id: 'assistant-internal',
    role: 'assistant',
    content: '',
    toolCalls: [{ id: 'call-1', type: 'function', function: { name: 'antimatter__read_file', arguments: '{}' } }],
  },
  { id: 'call-1', role: 'tool', toolCallId: 'call-1', name: 'antimatter__read_file', content: 'contents' },
  { id: 'assistant-final-internal', role: 'assistant', content: 'Found it.' },
];

test.beforeEach(() => clear());

test('resumes hidden tool history through the visible assistant alias', () => {
  remember('thread-1', expanded, ['user-1', 'visible-answer-1']);
  const next = resume('thread-1', [
    { id: 'user-1', role: 'user', content: 'inspect it' },
    { id: 'visible-answer-1', role: 'assistant', content: 'Found it.' },
    { id: 'user-2', role: 'user', content: 'continue' },
  ]);

  assert.deepEqual(next, [...expanded, { id: 'user-2', role: 'user', content: 'continue' }]);
  assert.ok(next?.some((message) => message.role === 'tool' && message.content === 'contents'));
});

test('supports a response id that differs from the request/run id', () => {
  remember('avatar', expanded, ['core-system', 'run-1', 'run-1-answer']);
  assert.ok(
    resume('avatar', [
      { id: 'core-system', role: 'system', content: 'persona' },
      { id: 'run-1', role: 'user', content: 'look' },
      { id: 'run-1-answer', role: 'assistant', content: 'done' },
      { id: 'run-2', role: 'user', content: 'again' },
    ])
  );
});

test('rejects unknown visible history and other threads', () => {
  remember('thread-1', expanded, ['user-1', 'visible-answer-1']);
  const incoming: Message[] = [
    { id: 'unknown', role: 'user', content: 'edited history' },
    { id: 'user-2', role: 'user', content: 'continue' },
  ];
  assert.equal(resume('thread-1', incoming), null);
  assert.equal(resume('thread-2', incoming), null);
});

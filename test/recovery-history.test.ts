import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareRecoveryHistory } from '../renderer/src/lib/recoveryHistory';
import { conversationRequestMessages } from '../renderer/src/lib/requestMessages';
import type { Message, ToolActivity } from '../renderer/src/types';

const completedTool: ToolActivity = {
  callId: 'call', requestId: 'answer', serverId: 'tools', serverName: 'Tools', toolName: 'shell_command',
  tier: 'read', status: 'done', args: '{"command":"directory listing"}', result: 'private tool output',
};

test('recovery keeps visible context through the selected checkpoint with fresh row identities', () => {
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'Original chat instructions' },
    {
      id: 'prompt', role: 'user', content: 'Keep this request.',
      attachments: [{ id: 'attachment', name: 'notes.txt', size: 4, content: 'file' }],
    },
    {
      id: 'answer', role: 'assistant', content: '<think>private reasoning</think>Useful update.\n<tool_call>{}</tool_call>',
      meta: { createdAt: 100, finishedAt: 200, chunks: 2, reasoningTokens: 20, tools: [completedTool] },
    },
    { id: 'loop', role: 'assistant', content: 'Looping after the selected checkpoint.' },
  ];
  const original = structuredClone(messages);
  const recovered = prepareRecoveryHistory(messages, 'answer');

  assert.deepEqual(recovered.map(({ id: _id, ...message }) => message), [
    { role: 'user', content: 'Keep this request.', meta: { createdAt: 0 } },
    { role: 'assistant', content: 'Useful update.', meta: { createdAt: 100 } },
  ]);
  assert.deepEqual(messages, original);
  assert.ok(recovered.every((message) => !messages.some((source) => source.id === message.id)));
  assert.deepEqual(conversationRequestMessages(recovered, { id: 'new', role: 'user', content: 'Resume here.' }), [
    { id: recovered[0].id, role: 'user', userOrigin: 'human', content: 'Keep this request.' },
    { id: recovered[1].id, role: 'assistant', content: 'Useful update.' },
    { id: 'new', role: 'user', userOrigin: 'human', content: 'Resume here.' },
  ]);
  assert.deepEqual(prepareRecoveryHistory(messages, 'missing'), []);
});

test('recovery skips interrupted and failed replies while preserving complete legacy prose', () => {
  const messages: Message[] = [
    { id: 'user', role: 'user', content: 'Discuss the literal <think> tag.' },
    { id: 'legacy', role: 'assistant', content: 'An imported reply.\n[TOOL_CALLS]{}', meta: { createdAt: 1 } },
    { id: 'incomplete', role: 'assistant', content: 'Interrupted text.', meta: { createdAt: 2, chunks: 1 } },
    { id: 'failed', role: 'assistant', content: 'Failed reply.', meta: { createdAt: 3, failed: true, finishedAt: 4 } },
    { id: 'pending', role: 'assistant', content: 'Waiting on approval.', meta: {
      createdAt: 4, tools: [{ ...completedTool, awaitingApproval: true }],
    } },
    { id: 'raw', role: 'assistant', content: '<tool_result>incomplete payload' },
  ];
  assert.deepEqual(prepareRecoveryHistory(messages).map(({ content }) => content), [
    'Discuss the literal <think> tag.', 'An imported reply.',
  ]);
});

test('recovery bounds copied history without losing the newest instruction', () => {
  const messages: Message[] = Array.from({ length: 24 }, (_, index) => ({
    id: `message-${index}`,
    role: index % 2 === 0 ? 'assistant' : 'user',
    content: `Start ${index} ${'😀'.repeat(4_000)} End ${index}`,
  }));
  const recovered = prepareRecoveryHistory(messages);
  assert.equal(recovered[0].role, 'user');
  assert.ok(recovered.length > 0 && recovered.length <= 16);
  assert.ok(recovered.reduce((sum, message) => sum + message.content.length, 0) <= 16_000);
  assert.ok(recovered.every(({ content }) => content.length <= 4_000 && new TextDecoder().decode(new TextEncoder().encode(content)) === content));
  assert.match(recovered.at(-1)!.content, /^Start 23 .* End 23$/s);
});

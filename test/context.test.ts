import assert from 'node:assert/strict';
import test from 'node:test';

import type { Message, ToolDefinition } from '../src/api/types';
import {
  compactionNotice,
  conversationTokens,
  fitToBudget,
  fitWithCompactionNotice,
  isCompactionNotice,
  promptBudget,
  toolDefinitionTokens,
} from '../src/main/context';
import type { ModelProfile } from '../src/main/modelProfiles';

const profile: ModelProfile = {
  modelId: 'test',
  contextTokens: 10_000,
  maxOutputTokens: 1_000,
  contextSource: 'override',
  outputSource: 'override',
  compaction: 'summarize',
};

const definition = (description: string): ToolDefinition => ({
  type: 'function',
  function: {
    name: 'run_command',
    description,
    parameters: {
      type: 'object',
      properties: { command: { type: 'string', description: 'The command to run.' } },
      required: ['command'],
    },
  },
});

test('prompt budget reserves the actual serialized tool definitions', () => {
  const small = [definition('Run one command.')];
  const large = [definition('Run one command.'.repeat(400)), definition('Read one file.'.repeat(400))];

  assert.ok(toolDefinitionTokens(large) > toolDefinitionTokens(small));
  assert.ok(promptBudget(profile, large) < promptBudget(profile, small));
  assert.equal(
    promptBudget(profile, large),
    Math.max(512, Math.floor((profile.contextTokens - profile.maxOutputTokens - toolDefinitionTokens(large)) * 0.9))
  );
});

const toolCall = (id: string) => ({
  id,
  type: 'function' as const,
  function: { name: 'antimatter__read_file', arguments: '{"path":"README.md"}' },
});

test('fit keeps a multi-call assistant request paired with all of its tool results', () => {
  const head: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Do the work.' },
  ];
  const exchange: Message[] = [
    { id: 'calls', role: 'assistant', content: '', toolCalls: [toolCall('a'), toolCall('b')] },
    { id: 'a', role: 'tool', toolCallId: 'a', name: 'read_file', content: 'first result' },
    { id: 'b', role: 'tool', toolCallId: 'b', name: 'read_file', content: 'second result' },
  ];
  const messages: Message[] = [
    ...head,
    { id: 'old', role: 'user', content: 'old '.repeat(2_000) },
    ...exchange,
  ];
  const budget = conversationTokens([...head, ...exchange]);
  const fit = fitToBudget(messages, budget);

  assert.deepEqual(fit.messages.map((message) => message.id), ['system', 'task', 'calls', 'a', 'b']);
  assert.equal(fit.estimatedTokens, conversationTokens(fit.messages));
  assert.equal(fit.overflowTokens, 0);
});

test('a preferred four-message tail never forces the fitted request over budget', () => {
  const head: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Do the work.' },
  ];
  const last: Message = { id: 'latest', role: 'assistant', content: 'latest result' };
  const messages: Message[] = [
    ...head,
    { id: 'one', role: 'user', content: 'one '.repeat(800) },
    { id: 'two', role: 'assistant', content: 'two '.repeat(800) },
    { id: 'three', role: 'user', content: 'three '.repeat(800) },
    last,
  ];
  const budget = conversationTokens([...head, last]);
  const fit = fitToBudget(messages, budget);

  assert.deepEqual(fit.messages.map((message) => message.id), ['system', 'task', 'latest']);
  assert.equal(fit.minimumRecentMet, false);
  assert.ok(fit.estimatedTokens <= budget);
});

test('an opening that cannot fit is preserved and reports its unavoidable overflow', () => {
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system '.repeat(300) },
    { id: 'task', role: 'user', content: 'task '.repeat(300) },
  ];
  const fit = fitToBudget(messages, 32);

  assert.deepEqual(fit.messages, messages);
  assert.equal(fit.estimatedTokens, conversationTokens(messages));
  assert.equal(fit.overflowTokens, fit.estimatedTokens - 32);
});

test('the newest complete group is never silently dropped to satisfy the budget', () => {
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    { id: 'old', role: 'assistant', content: 'old '.repeat(1_000) },
    { id: 'current', role: 'user', content: 'current '.repeat(1_000) },
  ];
  const budget = conversationTokens(messages.slice(0, 2));
  const fit = fitToBudget(messages, budget);

  assert.deepEqual(fit.messages.map((message) => message.id), ['system', 'task', 'current']);
  assert.ok(fit.overflowTokens > 0);
  assert.equal(fit.estimatedTokens, conversationTokens(fit.messages));
});

test('a previous compaction summary stays in the preserved opening', () => {
  const summary = compactionNotice(20, 'The project was scaffolded and tests passed.');
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    summary,
    { id: 'old', role: 'assistant', content: 'old '.repeat(1_000) },
    { id: 'latest', role: 'user', content: 'Continue.' },
  ];
  const budget = conversationTokens([messages[0], messages[1], summary, messages[4]]);
  const fit = fitToBudget(messages, budget);

  assert.ok(fit.messages.includes(summary));
  assert.equal(fit.headCount, 3);
});

test('accumulated summaries stay bounded and cannot crowd out the current request', () => {
  const summaries = Array.from({ length: 20 }, (_, index) =>
    compactionNotice(5, `summary ${index} `.repeat(20))
  );
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    ...summaries,
    { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) },
    { id: 'latest', role: 'user', content: 'Apply the current correction.' },
  ];
  const budget = conversationTokens([messages[0], messages[1], summaries.at(-1)!, messages.at(-1)!]);
  const fit = fitToBudget(messages, budget);

  assert.ok(fit.messages.some((message) => message.id === 'latest'));
  assert.ok(fit.messages.filter(isCompactionNotice).length <= 1);
  assert.equal(fit.overflowTokens, 0);
  assert.ok(fit.estimatedTokens <= budget);
});

test('an optional summary cannot push a compacted request back over budget', () => {
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) },
    { id: 'recent-user', role: 'user', content: 'Continue.' },
    { id: 'recent-answer', role: 'assistant', content: 'Working.' },
  ];
  const generic = compactionNotice(1);
  const budget = conversationTokens([messages[0], messages[1], generic, messages[3], messages[4]]);
  const fit = fitWithCompactionNotice(messages, budget, 'oversized summary '.repeat(1_000));

  assert.equal(fit.overflowTokens, 0);
  assert.ok(fit.estimatedTokens <= budget);
  assert.ok(fit.messages.some((message) => isCompactionNotice(message)));
  assert.equal(fit.messages.some((message) => message.content.includes('oversized summary')), false);
});

test('a summary that displaces real tail history falls back to the smaller generic marker', () => {
  const recent: Message[] = [
    { id: 'recent-1', role: 'user', content: 'one '.repeat(40) },
    { id: 'recent-2', role: 'assistant', content: 'two '.repeat(40) },
    { id: 'recent-3', role: 'user', content: 'three '.repeat(40) },
  ];
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) },
    ...recent,
  ];
  const generic = compactionNotice(1);
  const budget = conversationTokens([messages[0], messages[1], generic, ...recent]);
  const fit = fitWithCompactionNotice(messages, budget, 'SUMMARY '.repeat(50));

  assert.deepEqual(
    fit.messages.filter((message) => message.id.startsWith('recent-')).map((message) => message.id),
    recent.map((message) => message.id)
  );
  assert.ok(fit.messages.some((message) => isCompactionNotice(message)));
  assert.equal(fit.messages.some((message) => message.content.includes('SUMMARY SUMMARY')), false);
  assert.equal(fit.overflowTokens, 0);
});

test('a later compaction consolidates earlier summaries and keeps marker ids unique', () => {
  const old = compactionNotice(20, 'IMPORTANT SUMMARY');
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    old,
    { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) },
    { id: 'latest', role: 'user', content: 'Continue.' },
  ];
  const consolidated = 'IMPORTANT SUMMARY; NEW SUMMARY';
  const newMarker = compactionNotice(1, consolidated);
  const budget = conversationTokens([messages[0], messages[1], old, newMarker, messages[4]]);
  const fit = fitWithCompactionNotice(messages, budget, consolidated);
  const notices = fit.messages.filter(isCompactionNotice);

  assert.equal(notices.length, 1);
  assert.notEqual(notices[0].id, old.id);
  assert.match(notices[0].content, /IMPORTANT SUMMARY; NEW SUMMARY/);
  assert.equal(new Set(fit.messages.map((message) => message.id)).size, fit.messages.length);
  assert.equal(fit.overflowTokens, 0);
});

test('a compaction marker is omitted when the mandatory opening leaves it no room', () => {
  const opening: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
  ];
  const latest: Message = { id: 'latest', role: 'user', content: 'Continue.' };
  const fit = fitWithCompactionNotice(
    [...opening, { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) }, latest],
    conversationTokens([...opening, latest])
  );

  assert.deepEqual(fit.messages, [...opening, latest]);
  assert.equal(fit.compacted, 1);
  assert.equal(fit.overflowTokens, 0);
});

test('an optional summary never displaces the latest user request', () => {
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) },
    { id: 'latest', role: 'user', content: 'Please make this exact final adjustment. '.repeat(8) },
  ];
  const generic = compactionNotice(1);
  const budget = conversationTokens([messages[0], messages[1], generic, messages[3]]);
  const fit = fitWithCompactionNotice(messages, budget, 'S'.repeat(100));

  assert.ok(fit.messages.some((message) => message.id === 'latest'));
  assert.equal(fit.overflowTokens, 0);
  assert.equal(fit.messages.some((message) => message.content.includes('S'.repeat(100))), false);
});

test('a generic marker never displaces the latest fitted protocol group', () => {
  const messages: Message[] = [
    { id: 'system', role: 'system', content: 'system' },
    { id: 'task', role: 'user', content: 'Build it.' },
    { id: 'old', role: 'assistant', content: 'old '.repeat(2_000) },
    { id: 'latest', role: 'user', content: 'Continue.' },
  ];
  const budget = conversationTokens([messages[0], messages[1], messages[3]]);
  const fit = fitWithCompactionNotice(messages, budget);

  assert.deepEqual(fit.messages.map((message) => message.id), ['system', 'task', 'latest']);
  assert.equal(fit.compacted, 1);
  assert.equal(fit.overflowTokens, 0);
});

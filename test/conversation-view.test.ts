import assert from 'node:assert/strict';
import test from 'node:test';
import {
  carbonActions,
  conversationOutputs,
  conversationSources,
  conversationSubagents,
  sittingLabel,
  splitPath,
  splitWork,
  startsSitting,
} from '../renderer/src/lib/conversation';
import { buildTranscriptParts, toolActivitySummary } from '../renderer/src/lib/transcript';
import type { Message, ToolActivity } from '../renderer/src/types';

const call = (toolName: string, args: Record<string, unknown>, overrides: Partial<ToolActivity> = {}): ToolActivity => ({
  callId: `${toolName}-${JSON.stringify(args)}`,
  requestId: 'reply',
  serverId: 'antimatter',
  serverName: 'Antimatter tools',
  toolName,
  tier: 'write',
  args: JSON.stringify(args),
  status: 'done',
  ...overrides,
});

const reply = (id: string, createdAt: number, tools: ToolActivity[], content = ''): Message => ({
  id,
  role: 'assistant',
  content,
  meta: { createdAt, tools },
});

const asked = (id: string, createdAt: number, extra: Partial<Message> = {}): Message => ({
  id,
  role: 'user',
  content: 'do it',
  meta: { createdAt },
  ...extra,
});

test('outputs are the files the conversation wrote, newest first, each once', () => {
  const messages = [
    asked('u1', 1),
    reply('a1', 2, [
      call('write_file', { path: 'src/editor.py' }),
      call('write_file', { path: 'notes.md' }, { status: 'failed' }),
      call('read_file', { path: 'README.md' }, { tier: 'read' }),
    ]),
    asked('u2', 3),
    reply('a2', 4, [
      call('edit_file', { path: 'src/editor.py' }),
      call('write_file', { path: 'tests/test_editor.py' }, { status: 'denied' }),
      call('coding_write_file', { path: 'docs/usage.md' }),
    ]),
  ];

  // A failed or refused write left nothing behind, and a read is not an output.
  assert.deepEqual(conversationOutputs(messages), [
    { path: 'docs/usage.md', at: 4, edited: false },
    { path: 'src/editor.py', at: 4, edited: true },
  ]);

  // Touching an older file again makes it the newest, wherever it was first written.
  const again = [...messages, asked('u3', 5), reply('a3', 6, [call('edit_file', { path: 'src/editor.py' })])];
  assert.deepEqual(conversationOutputs(again).map((output) => output.path), ['src/editor.py', 'docs/usage.md']);
});

test('subagents are listed in the order they were started, once they exist', () => {
  const started = call('run_agent', { agent: 'explorer', task: 'Map it.' }, {
    tier: 'read',
    status: 'running',
    subagent: { taskId: 't1', agentId: 'explorer', agentName: 'Explorer', title: 'Map it' },
  });
  const finished = call('run_agent', { agent: 'security-reviewer', task: 'Review it.' }, {
    tier: 'read',
    result: 'Security reviewer finished.\n\nNothing found.',
    subagent: { taskId: 't2', agentId: 'security-reviewer', agentName: 'Security reviewer', title: 'Review it' },
  });
  // The main process never started this one: there was no such agent.
  const refused = call('run_agent', { agent: 'gimp-builder', task: 'Build it.' }, { tier: 'read', status: 'failed' });

  const subagents = conversationSubagents([asked('u', 1), reply('a', 2, [finished, refused, started])]);
  assert.deepEqual(subagents, [
    { taskId: 't2', agentId: 'security-reviewer', agentName: 'Security reviewer', title: 'Review it', messageId: 'a', status: 'done', report: 'Security reviewer finished.\n\nNothing found.' },
    { taskId: 't1', agentId: 'explorer', agentName: 'Explorer', title: 'Map it', messageId: 'a', status: 'running', report: null },
  ]);
});

test('sources are the attachments, newest first, each name once', () => {
  const file = (id: string, name: string) => ({ id, name, size: 10, content: 'x' });
  const sources = conversationSources([
    asked('u1', 1, { attachments: [file('1', 'smb.conf'), file('2', 'notes.txt')] }),
    asked('u2', 2, { attachments: [file('3', 'smb.conf')] }),
  ]);
  assert.deepEqual(sources.map((source) => source.id), ['3', '2']);
});

test("a turn's answer is what it wrote after its last action; everything before is the work", () => {
  const content = 'Checking.\n\nApplying.\n\nDone — both changes are in.';
  const first = content.indexOf('Applying');
  const last = content.indexOf('Done');
  const parts = buildTranscriptParts(content, [
    call('read_file', { path: 'a' }, { contentOffset: first }),
    call('write_file', { path: 'b' }, { contentOffset: last }),
  ]);
  const { work, answer } = splitWork(parts);
  assert.deepEqual(work.map((part) => part.kind), ['text', 'tools', 'text', 'tools']);
  assert.deepEqual(answer.map((part) => (part.kind === 'text' ? part.text : '')), ['Done — both changes are in.']);

  // No actions: all answer, nothing to fold.
  const plain = splitWork(buildTranscriptParts('Just words.'));
  assert.equal(plain.work.length, 0);
  assert.equal(plain.answer.length, 1);

  // An action last: all work, and no answer yet.
  const working = splitWork(buildTranscriptParts('Looking.', [call('read_file', { path: 'a' }, { contentOffset: 8 })]));
  assert.equal(working.answer.length, 0);
});

test('a time label marks a new sitting, not every message', () => {
  const minute = 60_000;
  const monday = new Date(2026, 8, 14, 9, 13).getTime();
  assert.equal(startsSitting(undefined, monday), true);
  assert.equal(startsSitting(monday, monday + 5 * minute), false);
  assert.equal(startsSitting(monday, monday + 30 * minute), true);
  // Past midnight is a new day however short the gap.
  const late = new Date(2026, 8, 14, 23, 55).getTime();
  assert.equal(startsSitting(late, late + 10 * minute), true);
  assert.equal(startsSitting(monday, undefined), false);
});

test('time labels say today, yesterday, a weekday, or a date', () => {
  const now = new Date(2026, 8, 16, 17, 30).getTime(); // Wednesday
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 8, day, hour, minute).getTime();
  assert.equal(sittingLabel(at(16, 14, 5), now, 'en-US'), 'Today 2:05 PM');
  assert.equal(sittingLabel(at(15, 9, 13), now, 'en-US'), 'Yesterday 9:13 AM');
  assert.equal(sittingLabel(at(14, 9, 13), now, 'en-US'), 'Monday 9:13 AM');
  assert.equal(sittingLabel(at(3, 9, 13), now, 'en-US'), 'Sep 3, 9:13 AM');
  assert.equal(sittingLabel(new Date(2025, 11, 24, 8, 0).getTime(), now, 'en-US'), 'Dec 24, 2025, 8:00 AM');
});

test('paths split into a name and the directory that holds it', () => {
  assert.deepEqual(splitPath('etc/samba/smb.conf.d/releases.conf'), { name: 'releases.conf', directory: 'etc/samba/smb.conf.d' });
  assert.deepEqual(splitPath('notes.md'), { name: 'notes.md', directory: '' });
  assert.deepEqual(splitPath('C:\\work\\out\\'), { name: 'out', directory: 'C:\\work' });
});

test('a handoff and a launch read as what they are in a one-line summary', () => {
  assert.equal(
    toolActivitySummary(call('run_agent', { agent: 'explorer', task: 'Map the tree.', title: 'Map the workspace' })),
    'Hand to explorer: Map the workspace'
  );
  assert.equal(toolActivitySummary(call('run_agent', { agent: 'explorer', task: 'Map the tree.' })), 'Hand to explorer: Map the tree.');
  assert.equal(toolActivitySummary(call('launch_program', { command: './build/editor' })), 'Start ./build/editor');
});

test("a run's record is read back as what it did, without the prompt it was given", () => {
  const carbon = [
    '# Carbon — abc',
    '',
    '- **model:** m (Sub)',
    '',
    '---',
    '',
    '## [0] note',
    '',
    '```\nExplorer — Map it (chat)\n```',
    '',
    '## [1] system',
    '',
    '```\nYou are the assistant inside Antimatter.\n```',
    '',
    '## [2] user',
    '',
    'You get your bearings in a codebase.',
    '',
    '## [3] list_directory',
    '',
    '```\nargs: {}\n```',
    '',
    '## [4] assistant',
    '',
    'Two entries.',
    '',
  ].join('\n');
  const kept = carbonActions(carbon);
  assert.match(kept, /^## \[0\] note/);
  assert.match(kept, /## \[3\] list_directory/);
  assert.match(kept, /Two entries\./);
  assert.doesNotMatch(kept, /bearings|inside Antimatter|Carbon — abc/);

  // A conversation's carbon labels a subagent's entries with its name; those prompts go too.
  const mirrored = '## [6] Explorer · system\n\nprompt\n\n## [7] Explorer · user\n\nbrief\n\n## [8] Explorer · list_directory\n\nargs\n';
  assert.equal(carbonActions(mirrored), '## [8] Explorer · list_directory\n\nargs\n');
});

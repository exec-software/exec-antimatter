import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChatImport, type ParsedImportConversation } from '../src/main/chatImports/parsers';

// Synthetic records matching Cursor agent transcript/Markdown exports, Gemini CLI's
// chatRecordingTypes.ts journal, and Antigravity's plaintext hook transcript.
const at = '2026-12-01T12:00:00.000Z';
const later = '2026-12-01T12:02:00.000Z';
const jsonl = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n');
const text = (value: string) => ({ type: 'text', text: value });
const turns = (conversation: ParsedImportConversation) => conversation.messages.map(({ role, content }) => [role, content]);

const cursor = (role: string, ...content: unknown[]) => ({ role, message: { content } });
const cursorId = '00112233-4455-4677-8899-aabbccddeeff';

test('Cursor JSONL imports readable message text while excluding structured context, tool arguments, and redacted reasoning', () => {
  const question = { ...cursor('user', text('<user_info>INJECTED</user_info>\n<user_query>\nFix the fixture.\n</user_query>')), timestamp: at };
  const parsed = parseChatImport(jsonl([
    { type: 'metadata', metadata: { overview: 'INTERNAL_OVERVIEW' } },
    cursor('system', text('SYSTEM_ONLY')),
    question,
    cursor('user', text('<timestamp>INTERNAL_TIME</timestamp>')),
    { ...cursor('user', text('SYNTHETIC')), synthetic: true },
    { ...cursor('assistant', { type: 'thinking', text: 'INTERNAL_THOUGHT' }, text('[REDACTED]\n\nFixed.'), {
      type: 'tool_use', name: 'shell', input: { token: 'TOOL_INPUT' },
    }), timestamp: later },
    { type: 'turn_ended', error: 'ERROR_DETAILS' },
  ]), `${cursorId}.jsonl`);
  const [conversation] = parsed.conversations;
  assert.equal(conversation.source, 'cursor');
  assert.equal(conversation.format, 'cursor-jsonl');
  assert.equal(conversation.externalId, cursorId);
  assert.equal(conversation.createdAt, Date.parse(at));
  assert.equal(conversation.updatedAt, Date.parse(later));
  assert.deepEqual(turns(conversation), [['user', 'Fix the fixture.'], ['assistant', 'Fixed.']]);
  assert.equal(conversation.messages.some((message) => message.meta.tools), false);
  assert.doesNotMatch(JSON.stringify(parsed), /INJECTED|INTERNAL_|SYSTEM_ONLY|SYNTHETIC|TOOL_INPUT|ERROR_DETAILS|\[REDACTED\]/);
  assert.ok(parsed.warnings.some((warning) => /combine assistant prose with reasoning/.test(warning)));
  assert.equal(parseChatImport(jsonl([question]), `${cursorId}.jsonl`).conversations[0].externalId, cursorId);
});

test('Cursor Markdown recognizes exported labels without treating fenced code or prose dividers as new turns', () => {
  const markdown = [
    '# Fixture title', '_Exported on 12/1/2026 at 07:00:00 EST from Cursor (3.26.13)_', '',
    '---', '', '**User**', '', '    literal code', '', '---', '', 'Still the first message.', '',
    '---', '', '**Cursor**', '', '```markdown', '---', '**User**', '```', '', 'Answer text.', '',
    '---', '', '**User**', '', 'Follow up.', '',
  ].join('\r\n');
  const [conversation] = parseChatImport(markdown, 'chat.md').conversations;
  assert.equal(conversation.format, 'cursor-markdown');
  assert.equal(conversation.title, 'Fixture title');
  assert.deepEqual(turns(conversation), [
    ['user', '    literal code\n\n---\n\nStill the first message.'],
    ['assistant', '```markdown\n---\n**User**\n```\n\nAnswer text.'],
    ['user', 'Follow up.'],
  ]);
  assert.equal(parseChatImport(markdown, 'copy.md').conversations[0].externalId, conversation.externalId);
  assert.throws(() => parseChatImport('# Arbitrary Markdown\n\n**User**\nOne line', 'notes.md', { source: 'cursor' }), /Invalid JSON|not a supported/);
  assert.throws(() => parseChatImport('# Empty\n_Exported on test from Cursor_\n', 'empty.md'), /no supported user or assistant/);
});

const geminiHeader = { sessionId: 'gemini-fixture', projectHash: 'PRIVATE_PROJECT', startTime: at, lastUpdated: later };
const gemini = (id: string, type: string, content: unknown, extra: object = {}) => ({ id, type, content, timestamp: at, ...extra });

test('Gemini CLI session JSON uses visible prompt parts, and filters injected and synthetic user content', () => {
  const messages = [
    gemini('1', 'user', [{ text: '<session_context>INJECTED</session_context>' }]),
    gemini('2', 'user', [{ text: 'RAW_PROMPT' }], { displayContent: [{ text: 'User-visible ' }, { text: 'prompt. ' }, { fileData: { mimeType: 'image/png', fileUri: 'PRIVATE_FILE' } }] }),
    gemini('3', 'gemini', [{ text: 'PRIVATE_THOUGHT', thought: true }, { functionCall: { args: 'PRIVATE_TOOL_ARGS' } }, { text: 'Visible answer.' }], { thoughts: ['OTHER_THOUGHT'], toolCalls: [{ result: 'PRIVATE_TOOL_OUTPUT' }] }),
    gemini('4', 'user', [{ functionResponse: { response: 'PRIVATE_TOOL_OUTPUT' } }, { text: '<hook_context>PRIVATE_HOOK</hook_context>' }]),
    gemini('5', 'warning', 'PRIVATE_WARNING'),
    gemini('6', 'user', [{ text: 'Follow up.' }, { text: '<hook_context>PRIVATE_TRAILING_HOOK</hook_context>' }]),
  ];
  const parsed = parseChatImport(JSON.stringify({ ...geminiHeader, messages, memoryScratchpad: { workflowSummary: 'PRIVATE_MEMORY' } }), 'session.json');
  const [conversation] = parsed.conversations;
  assert.equal(conversation.source, 'gemini');
  assert.equal(conversation.format, 'gemini-session');
  assert.equal(conversation.externalId, 'gemini-fixture');
  assert.equal(conversation.updatedAt, Date.parse(later));
  assert.deepEqual(turns(conversation), [['user', 'User-visible prompt. [Imported image omitted — attachment data is not loaded.]'], ['assistant', 'Visible answer.'], ['user', 'Follow up.']]);
  assert.doesNotMatch(JSON.stringify(parsed), /INJECTED|RAW_PROMPT|PRIVATE_|OTHER_THOUGHT/);
});

test('Gemini CLI JSONL imports only the branch left by checkpoints, patches, and rewinds', () => {
  const rows = [
    geminiHeader,
    gemini('checkpoint-discarded', 'assistant', 'PREVIOUS_CHECKPOINT'),
    { $set: { lastUpdated: later, messages: [gemini('u', 'user', '1'), gemini('a', 'gemini', 'PREVIOUS_TEXT')] } },
    gemini('rewound', 'user', 'REWOUND'),
    gemini('rewound-answer', 'gemini', 'REWOUND_ANSWER'),
    { $rewindTo: 'rewound' },
    gemini('u2', 'user', '3'),
    gemini('removed', 'gemini', 'REMOVED'),
    { $patch: { id: 'u2', content: '4', updates: [{ id: 'a', content: [{ text: '2' }], toolCalls: [{ id: 'secret', result: 'IGNORED_PATCH_TOOL' }] }], removeIds: ['removed'], orderIds: ['u2', 'a'] } },
  ];
  const parsed = parseChatImport(jsonl(rows), 'session.jsonl');
  assert.deepEqual(turns(parsed.conversations[0]), [['user', '1'], ['user', '4'], ['assistant', '2']]);
  assert.doesNotMatch(JSON.stringify(parsed), /PREVIOUS_|REWOUND|REMOVED|IGNORED_PATCH_TOOL/);
  assert.throws(() => parseChatImport(jsonl([...rows, { $rewindTo: 10 }]), 'session.jsonl'), /identifier/);
  assert.throws(() => parseChatImport(jsonl([...rows, { $patch: { removeIds: 10 } }]), 'session.jsonl'), /message patch is invalid/);
  assert.throws(() => parseChatImport(jsonl([...rows, { $set: { sessionId: 'other' } }]), 'session.jsonl'), /Mixed Gemini CLI session/);
});

test('Antigravity imports only explicitly authored user input and model response text with a stable supplied session id', () => {
  const rows = [
    { step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Implement it.', created_at: at },
    { step_index: 1, type: 'USER_INPUT', source: 'SYSTEM', content: 'INJECTED' },
    { step_index: 2, type: 'GENERIC', source: 'MODEL', content: 'TOOL_RESULT' },
    { step_index: 3, type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'Implemented.', thinking: 'REASONING', tool_calls: [{ args: { token: 'TOOL_ARGS' } }], created_at: later },
  ];
  const hint = { source: 'antigravity' as const, externalId: 'antigravity-fixture' };
  const parsed = parseChatImport(jsonl(rows), 'transcript.jsonl', hint);
  assert.equal(parsed.conversations[0].source, 'antigravity');
  assert.equal(parsed.conversations[0].format, 'antigravity-jsonl');
  assert.equal(parsed.conversations[0].externalId, 'antigravity-fixture');
  assert.equal(parsed.conversations[0].createdAt, Date.parse(at));
  assert.equal(parsed.conversations[0].updatedAt, Date.parse(later));
  assert.deepEqual(turns(parsed.conversations[0]), [['user', 'Implement it.'], ['assistant', 'Implemented.']]);
  assert.doesNotMatch(JSON.stringify(parsed), /INJECTED|TOOL_RESULT|REASONING|TOOL_ARGS/);
  assert.equal(parseChatImport(jsonl(rows.slice(0, 1)), 'transcript.jsonl', hint).conversations[0].externalId, 'antigravity-fixture');
  assert.throws(() => parseChatImport(jsonl([...rows, cursor('user', text('Mixed'))]), 'transcript.jsonl'), /Mixed chat formats/);
  assert.throws(() => parseChatImport(`${jsonl(rows)}\n{"truncated":`, 'transcript.jsonl'), /Invalid JSON at line 5/);
});

import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import * as conversations from '../src/main/conversations';
import type { TypedGuidance } from '../src/api/typedGuidance';

function fixture(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-conversation-repository-'));
  const path = join(root, 'conversations.json');
  const previous = conversations.location();
  conversations.useStorePath(path);
  t.after(() => {
    conversations.useStorePath(previous);
    rmSync(root, { recursive: true, force: true });
  });
  return path;
}

test('typed steering receipts are durable, idempotent, bounded and independent of assistant prose', (t) => {
  const path = fixture(t);
  conversations.save({ threads: [{ id: 'typed-thread', title: 'Typed steering', projectId: 'inbox', createdAt: 1,
    messages: [{ id: 'answer', role: 'assistant', content: 'Partial answer', meta: { createdAt: 2 } }] }], activeThreadId: 'typed-thread', pinned: [], drafts: {} });
  const queued: TypedGuidance = { id: 'accepted', text: 'Stop the old task and work on this one.', at: 3, contentOffset: 7, status: 'queued' };
  const first = conversations.recordTypedGuidance('typed-thread', 'answer', [queued]);
  const delivered = conversations.recordTypedGuidance('typed-thread', 'answer', [{ ...queued, status: 'delivered' }]);
  assert.ok(delivered.revision > first.revision);
  assert.equal(conversations.recordTypedGuidance('typed-thread', 'answer', [queued]).revision, delivered.revision);
  conversations.useStorePath(path);
  const restored = conversations.snapshot().threads[0].messages[0];
  assert.equal(restored.content, 'Partial answer');
  assert.deepEqual(restored.meta.typedGuidance, [{ ...queued, status: 'delivered' }]);
  assert.equal(restored.meta.voiceGuidance, undefined);
  const many = Array.from({ length: 300 }, (_, index) => ({ ...queued, id: `extra-${index}` }));
  const bounded = conversations.recordTypedGuidance('typed-thread', 'answer', many);
  assert.equal(bounded.messages[0].meta.typedGuidance?.length, 256);
  assert.equal(bounded.messages[0].meta.typedGuidance?.[0].status, 'delivered');
});

test('v1 files migrate to durable v2 while the renderer compatibility API stays v1', (t) => {
  const path = fixture(t);
  writeFileSync(path, JSON.stringify({
    version: 1,
    threads: [{
      id: 'thread-one',
      title: 'Legacy thread',
      projectId: 'inbox',
      createdAt: 10,
      directory: '/private/project',
      messages: [{ id: 'user-one', role: 'user', content: 'hello' }],
    }],
    activeThreadId: 'thread-one',
    pinned: [],
    drafts: { 'thread-one': { text: 'unfinished', attachments: [] } },
  }));

  const legacy = conversations.load();
  assert.equal(legacy.version, 1);
  assert.equal(legacy.threads[0].title, 'Legacy thread');
  assert.equal(legacy.drafts['thread-one'].text, 'unfinished');

  const authoritative = conversations.snapshot();
  assert.equal(authoritative.version, 2);
  assert.equal(authoritative.revision, 1);
  assert.equal(authoritative.threads[0].revision, 1);
  assert.equal(authoritative.threads[0].messages[0].meta.createdAt, 10);

  const disk = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(disk.version, 2);
  assert.equal(disk.revision, 1);
  assert.equal(disk.threads[0].revision, 1);
});

test('typed operations advance store and thread revisions and reject stale writers', (t) => {
  fixture(t);
  const changes: conversations.ConversationChange[] = [];
  const unsubscribe = conversations.subscribe((change) => changes.push(change));
  t.after(unsubscribe);

  let thread = conversations.createThread({
    id: 'thread',
    projectId: 'project',
    title: 'A thread',
    createdAt: 100,
    providerId: 'provider',
    modelId: 'model',
    directory: '/host/private/project',
    accessMode: 'ask',
  }, 0);
  assert.equal(thread.revision, 1);
  assert.equal(conversations.snapshot().revision, 1);
  assert.throws(
    () => conversations.createThread({ id: 'stale', projectId: 'project', createdAt: 101 }, 0),
    (error: unknown) => error instanceof conversations.RevisionConflictError && error.scope === 'store'
  );

  thread = conversations.appendUserMessage('thread', {
    id: 'user',
    content: 'Please inspect this.',
    createdAt: 110,
    attachments: [{
      id: 'attachment',
      name: '/home/person/secrets/request.txt',
      size: 12,
      content: 'private attachment bytes',
      assetId: 'asset-input',
    }],
  }, thread.revision);
  assert.equal(thread.revision, 2);

  thread = conversations.beginAssistantMessage('thread', {
    id: 'assistant',
    createdAt: 111,
    modelId: 'model',
    sourceName: 'Local source',
  }, thread.revision);
  assert.equal(thread.revision, 3);

  thread = conversations.appendAssistantDelta('thread', 'assistant', 'Working.', 112, thread.revision);
  assert.equal(thread.messages.at(-1)?.content, 'Working.');
  assert.equal(thread.messages.at(-1)?.meta.firstTokenAt, 112);

  thread = conversations.upsertToolActivity('thread', 'assistant', {
    callId: 'provider-call',
    activityId: 'activity-one',
    approvalId: 'approval-one',
    requestId: 'assistant',
    contentOffset: 8,
    serverId: 'antimatter',
    serverName: 'Antimatter tools',
    toolName: 'write_file',
    tier: 'write',
    args: '{"path":"/host/private/project/file.txt","token":"secret"}',
    result: 'wrote /host/private/project/file.txt through https://provider.invalid/v1',
    status: 'pending',
    awaitingApproval: true,
    caution: 'provider https://provider.invalid/v1',
    preview: {
      kind: 'image',
      title: 'Result',
      target: '/host/private/project/result.png',
      workspace: '/host/private/project',
      assetId: 'asset-preview',
    },
  }, 113, thread.revision);
  const toolRevision = thread.revision;

  thread = conversations.upsertToolActivity('thread', 'assistant', {
    callId: 'provider-call',
    activityId: 'activity-one',
    requestId: 'assistant',
    serverName: 'Antimatter tools',
    toolName: 'write_file',
    tier: 'write',
    status: 'done',
    result: 'done',
  }, 114, thread.revision);
  assert.equal(thread.messages.at(-1)?.meta.tools?.length, 1);
  assert.equal(thread.messages.at(-1)?.meta.tools?.[0].status, 'done');

  assert.throws(
    () => conversations.renameThread('thread', 'stale rename', toolRevision),
    (error: unknown) => error instanceof conversations.RevisionConflictError && error.scope === 'thread'
  );

  thread = conversations.finishAssistantMessage('thread', 'assistant', 120, thread.revision);
  assert.equal(thread.messages.at(-1)?.meta.finishedAt, 120);
  assert.equal(thread.messages.at(-1)?.meta.failed, false);
  assert.deepEqual(changes.map((change) => change.kind), [
    'create',
    'append-user',
    'begin-assistant',
    'append-delta',
    'upsert-tool',
    'upsert-tool',
    'finish',
  ]);
  assert.deepEqual(changes.map((change) => change.revision), [1, 2, 3, 4, 5, 6, 7]);
});

test('alternating assistant deltas preserve JSON text and tool sidecars across reload', (t) => {
  const path = fixture(t);
  const activity = {
    callId: 'file', activityId: 'file', requestId: 'reply', serverName: 'Workspace', toolName: 'read_file',
    tier: 'read' as const, status: 'done' as const, args: '{"path":"資料.txt"}', result: 'Output: "α"\n\t',
  };
  conversations.save({ threads: [
    { id: 'first', title: 'First', createdAt: 1, messages: [
      { id: 'reply', role: 'assistant', content: '', meta: { createdAt: 2, tools: [activity] } },
    ] },
    { id: 'second', title: 'Second', createdAt: 3, messages: [
      { id: 'reply', role: 'assistant', content: '', meta: { createdAt: 4 } },
    ] },
  ] });
  const initial = conversations.snapshot();
  const revisions = new Map(initial.threads.map(({ id, revision }) => [id, revision]));
  const expected = { first: '', second: '' };
  const deltas = [
    ['first', 'Quote: " \\ \ud83d'], ['second', 'Παράδειγμα\r\n'],
    ['first', '\ude80\n\u0000'], ['second', '\t終わり \\'],
  ] as const;
  for (const [index, [threadId, delta]] of deltas.entries()) {
    const updated = conversations.appendAssistantDelta(threadId, 'reply', delta, index + 5, revisions.get(threadId)!);
    revisions.set(threadId, updated.revision);
    expected[threadId] += delta;

    const bytes = readFileSync(path, 'utf8');
    const stored = JSON.parse(bytes) as conversations.ConversationsSnapshot;
    assert.equal(bytes, `${JSON.stringify(stored)}\n`);
    assert.equal(stored.revision, initial.revision + index + 1);
    assert.deepEqual(Object.fromEntries(stored.threads.map(({ id, messages }) => [id, messages[0].content])), expected);
    assert.deepEqual(new Map(stored.threads.map(({ id, revision }) => [id, revision])), revisions);
    const tool = stored.threads.find(({ id }) => id === 'first')!.messages[0].meta.tools?.[0];
    assert.equal(tool?.activityId, activity.activityId);
    assert.equal(tool?.args, undefined);
    assert.equal(tool?.result, undefined);
  }

  const beforeReload = conversations.snapshot();
  conversations.useStorePath(path);
  const reloaded = conversations.snapshot();
  assert.deepEqual(reloaded, beforeReload);
  const tool = reloaded.threads.find(({ id }) => id === 'first')!.messages[0].meta.tools?.[0];
  assert.equal(tool?.args, activity.args);
  assert.equal(tool?.result, activity.result);
});

test('a different store path preserves its own thread text even with matching IDs and revisions', (t) => {
  const firstPath = fixture(t);
  conversations.save({ threads: [
    { id: 'same', title: 'Same identity', createdAt: 1, messages: [
      { id: 'reply', role: 'assistant', content: 'First profile only', meta: { createdAt: 2 } },
    ] },
    { id: 'edited', title: 'Before edit', createdAt: 3 },
  ] });
  const firstBytes = readFileSync(firstPath);
  const second = conversations.snapshot();
  second.threads.find(({ id }) => id === 'same')!.messages[0].content = 'Second profile only';
  const edited = second.threads.find(({ id }) => id === 'edited')!;
  const secondPath = join(mkdtempSync(join(dirname(firstPath), 'second-profile-')), 'conversations.json');
  writeFileSync(secondPath, `${JSON.stringify(second)}\n`);

  conversations.useStorePath(secondPath);
  conversations.renameThread(edited.id, 'After edit', edited.revision);
  const persisted = JSON.parse(readFileSync(secondPath, 'utf8')) as conversations.ConversationsSnapshot;
  assert.equal(persisted.threads.find(({ id }) => id === 'edited')?.title, 'After edit');
  assert.equal(persisted.threads.find(({ id }) => id === 'same')?.messages[0].content, 'Second profile only');
  assert.deepEqual(readFileSync(firstPath), firstBytes);
});

test('a failed streaming checkpoint leaves the prior revision available for retry', (t) => {
  const path = fixture(t);
  conversations.save({ threads: [{ id: 'chat', title: 'Chat', createdAt: 1, messages: [
    { id: 'reply', role: 'assistant', content: 'First', meta: { createdAt: 2 } },
  ] }] });
  const previous = conversations.snapshot();
  const previousBytes = readFileSync(path);
  const revision = previous.threads[0].revision;
  const changes: conversations.ConversationChange[] = [];
  t.after(conversations.subscribe((change) => changes.push(change)));
  const fault = t.mock.method(fs, 'writevSync', () => { throw new Error('Synthetic write failure'); });
  syncBuiltinESMExports();
  try {
    assert.throws(() => conversations.appendAssistantDelta('chat', 'reply', ' failed', 3, revision), /Synthetic write failure/);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(conversations.snapshot(), previous);
  assert.deepEqual(readFileSync(path), previousBytes);
  assert.deepEqual(changes, []);

  const saved = conversations.appendAssistantDelta('chat', 'reply', ' retry', 4, revision);
  assert.equal(saved.revision, revision + 1);
  assert.equal(saved.messages[0].content, 'First retry');
  assert.equal(changes.length, 1);
  conversations.useStorePath(path);
  assert.equal(conversations.snapshot().threads[0].messages[0].content, 'First retry');
});

test('public-channel identity projection omits private content and cannot mutate stored chats', (t) => {
  fixture(t);
  conversations.save({
    threads: [{ id: 'public-participant', title: 'Shared work', createdAt: 1,
      directory: '/project', providerId: 'private-provider', accessMode: 'full',
      messages: [{ id: 'secret', role: 'user', content: 'private transcript',
        attachments: [{ id: 'a', name: 'secret.txt', size: 12, content: 'secret bytes' }],
        meta: { createdAt: 1 } }] }],
    drafts: { 'public-participant': { text: 'private draft', attachments: [] } },
  });
  const identity = conversations.chatMetadata();
  assert.deepEqual(identity, [{ id: 'public-participant', title: 'Shared work', directory: '/project' }]);
  identity[0].title = 'Changed outside the store';
  assert.equal(conversations.snapshot().threads[0].title, 'Shared work');
  assert.equal(conversations.snapshot().threads[0].messages[0].content, 'private transcript');
});

test('failure, pin, rename and delete are atomic revisioned mutations', (t) => {
  const path = fixture(t);
  let thread = conversations.createThread({ id: 'thread', projectId: 'inbox', createdAt: 1 }, 0);
  thread = conversations.beginAssistantMessage('thread', { id: 'answer', createdAt: 2 }, thread.revision);
  thread = conversations.appendAssistantDelta('thread', 'answer', 'Partial', 3, thread.revision);
  thread = conversations.failAssistantMessage('thread', 'answer', {
    finishedAt: 4,
    userMessage: 'The source became unavailable.',
  }, thread.revision);
  assert.equal(thread.messages[0].content, 'Partial');
  assert.equal(thread.messages[0].meta.failed, true);
  assert.deepEqual(thread.messages[0].meta.operationalError, {
    kind: 'operational-error', message: 'The source became unavailable.', at: 4,
  });
  conversations.useStorePath(path);
  assert.deepEqual(conversations.snapshot().threads[0].messages[0].meta.operationalError,
    thread.messages[0].meta.operationalError, 'diagnostic detail survives a process reload without entering prose');
  assert.equal(conversations.remoteProjection().threads[0].messages[0].content, 'Partial');
  assert.equal('operationalError' in conversations.remoteProjection().threads[0].messages[0], false,
    'private diagnostics do not leak into the mobile message DTO');

  thread = conversations.renameThread('thread', 'Renamed', thread.revision);
  thread = conversations.setThreadPinned('thread', 50, thread.revision);
  assert.equal(thread.title, 'Renamed');
  assert.equal(thread.pinnedAt, 50);

  const stale = thread.revision - 1;
  assert.throws(() => conversations.deleteThread('thread', stale), conversations.RevisionConflictError);
  const deleted = conversations.deleteThread('thread', thread.revision);
  assert.equal(deleted.threads.length, 0);
  assert.equal(deleted.revision, 7);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).threads.length, 0);
});

test('remote effect markers commit atomically, survive renderer saves, and outlive deletion', (t) => {
  const path = fixture(t);
  const createEffect: conversations.RemoteConversationEffect = {
    id: 'a'.repeat(43),
    payloadHash: 'A'.repeat(43),
    kind: 'thread.create',
    appliedAt: 10,
    result: { threadId: 'thread', clientThreadId: 'android-thread' },
  };
  let thread = conversations.createThread({
    id: 'thread',
    projectId: 'inbox',
    title: 'Created once',
    createdAt: 1,
  }, 0, createEffect);
  assert.equal(conversations.hasRemoteEffect(createEffect), true);
  assert.deepEqual(conversations.remoteEffect(createEffect)?.result, createEffect.result);
  assert.equal((conversations.load() as Record<string, unknown>).remoteEffects, undefined);

  conversations.save(conversations.load());
  assert.equal(conversations.hasRemoteEffect(createEffect), true, 'compatibility saves must preserve hidden markers');
  conversations.useStorePath(path);
  assert.deepEqual(conversations.remoteEffect(createEffect)?.result, createEffect.result);

  const renameEffect: conversations.RemoteConversationEffect = {
    id: 'b'.repeat(43),
    payloadHash: 'B'.repeat(43),
    kind: 'thread.rename',
    appliedAt: 11,
  };
  thread = conversations.renameThread(thread.id, 'Renamed once', thread.revision, renameEffect);
  const afterRename = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(afterRename.threads[0].title, 'Renamed once');
  assert.equal(afterRename.remoteEffects[renameEffect.id].payloadHash, renameEffect.payloadHash);

  const deleteEffect: conversations.RemoteConversationEffect = {
    id: 'c'.repeat(43),
    payloadHash: 'C'.repeat(43),
    kind: 'thread.delete',
    appliedAt: 12,
  };
  conversations.deleteThread(thread.id, thread.revision, deleteEffect);
  assert.equal(conversations.snapshot().threads.length, 0);
  assert.equal(conversations.hasRemoteEffect(deleteEffect), true, 'delete reconciliation cannot depend on a live thread');
  assert.throws(
    () => conversations.hasRemoteEffect({ ...deleteEffect, payloadHash: 'D'.repeat(43) }),
    /different content/i
  );
});

test('thread model changes persist both routing identities behind the thread revision', (t) => {
  fixture(t);
  let thread = conversations.createThread({
    id: 'thread',
    projectId: 'inbox',
    createdAt: 1,
    providerId: 'old-provider',
    modelId: 'old-model',
  }, 0);

  const staleRevision = thread.revision;
  thread = conversations.setThreadModel(
    thread.id,
    'new-provider',
    'org/nemotron-super',
    thread.revision
  );

  assert.equal(thread.providerId, 'new-provider');
  assert.equal(thread.modelId, 'org/nemotron-super');
  assert.equal(conversations.remoteProjection(thread.id).threads[0].providerId, 'new-provider');
  assert.equal(conversations.remoteProjection(thread.id).threads[0].modelId, 'org/nemotron-super');
  assert.throws(
    () => conversations.setThreadModel(thread.id, 'third-provider', 'third-model', staleRevision),
    conversations.RevisionConflictError
  );
});

test('desktop chat thinking overrides survive reload and can be cleared', (t) => {
  const path = fixture(t);
  const thinkingOverride = { providerId: 'local', modelId: 'Qwen4-35B-A3B', level: 'ultra' };
  conversations.save({
    threads: [{ id: 'chat', title: 'Thinking test', createdAt: 1, thinkingOverride }],
    activeThreadId: 'chat', pinned: [], drafts: {},
  });

  conversations.useStorePath(path);
  const loaded = conversations.load();
  assert.deepEqual(loaded.threads[0].thinkingOverride, thinkingOverride);
  assert.equal(Object.hasOwn(conversations.remoteProjection('chat').threads[0], 'thinkingOverride'), false);

  const removed = conversations.save({
    ...loaded, threads: [{ ...loaded.threads[0], thinkingOverride: { ...thinkingOverride, level: 'default' } }],
  });
  assert.equal(removed.threads[0].thinkingOverride, undefined);
});

test('remote projection is an allowlist without host paths, inline bytes, raw tool data or URLs', (t) => {
  fixture(t);
  let thread = conversations.createThread({
    id: 'thread',
    projectId: 'project',
    createdAt: 1,
    directory: '/host/private/project',
    accessMode: 'full',
  }, 0);
  thread = conversations.appendUserMessage('thread', {
    id: 'user',
    content: 'ordinary visible text',
    createdAt: 2,
    attachments: [{
      id: 'attachment',
      name: 'C:\\Users\\person\\secret.txt',
      size: 7,
      content: 'INLINE-SECRET',
      assetId: 'asset-input',
    }],
  }, thread.revision);
  thread = conversations.beginAssistantMessage('thread', { id: 'assistant', createdAt: 3 }, thread.revision);
  conversations.upsertToolActivity('thread', 'assistant', {
    callId: 'call',
    activityId: 'activity',
    requestId: 'assistant',
    serverName: 'Tools',
    toolName: 'preview_image',
    tier: 'read',
    args: 'INLINE-ARGS /host/private/project',
    result: 'INLINE-RESULT https://provider.invalid/v1',
    caution: 'https://provider.invalid/v1',
    status: 'done',
    preview: {
      kind: 'image',
      title: 'Preview',
      target: '/host/private/project/result.png',
      workspace: '/host/private/project',
      assetId: 'asset-preview',
    },
  }, 4, thread.revision);

  const projected = conversations.remoteProjection('thread');
  const serialized = JSON.stringify(projected);
  assert.equal(projected.threads[0].messages[0].attachments[0].name, 'secret.txt');
  assert.equal(projected.threads[0].messages[0].attachments[0].assetId, 'asset-input');
  assert.deepEqual(projected.threads[0].messages[1].tools[0].preview, {
    kind: 'image',
    title: 'Preview',
    assetId: 'asset-preview',
  });
  assert.doesNotMatch(serialized, /INLINE-SECRET|INLINE-ARGS|INLINE-RESULT/);
  assert.doesNotMatch(serialized, /host\/private|provider\.invalid|C:\\\\Users/);
  assert.equal('directory' in projected.threads[0], false);
  assert.equal('drafts' in projected, false);
  assert.equal('args' in projected.threads[0].messages[1].tools[0], false);
  assert.equal('result' in projected.threads[0].messages[1].tools[0], false);
});

test('compatibility saves keep stable revisions for unchanged threads and clone returned state', (t) => {
  fixture(t);
  const first = conversations.save({
    threads: [{ id: 'thread', title: 'Thread', projectId: 'inbox', createdAt: 1, messages: [] }],
    activeThreadId: 'thread',
    pinned: [],
    drafts: {},
  });
  assert.equal(first.version, 1);
  const initial = conversations.snapshot();
  assert.equal(initial.revision, 1);
  assert.equal(initial.threads[0].revision, 1);

  conversations.save(first);
  const unchanged = conversations.snapshot();
  assert.equal(unchanged.revision, 1);
  assert.equal(unchanged.threads[0].revision, 1);

  first.threads[0].title = 'Mutated caller copy';
  assert.equal(conversations.snapshot().threads[0].title, 'Thread');

  conversations.save({ ...first, threads: [{ ...first.threads[0], title: 'Saved change' }] });
  const changed = conversations.snapshot();
  assert.equal(changed.revision, 2);
  assert.equal(changed.threads[0].revision, 2);
  assert.equal(changed.threads[0].title, 'Saved change');

  const conflicts: conversations.ConversationChange[] = [];
  const unsubscribe = conversations.subscribe((change) => {
    if (change.kind === 'conflict') conflicts.push(change);
  });
  t.after(unsubscribe);
  conversations.save({
    ...first,
    threads: [{ ...first.threads[0], revision: 1, title: 'Stale overwrite' }],
  });
  const preserved = conversations.snapshot();
  assert.equal(preserved.revision, 2);
  assert.equal(preserved.threads[0].revision, 2);
  assert.equal(preserved.threads[0].title, 'Saved change');
  assert.deepEqual(conflicts, [{
    kind: 'conflict',
    revision: 2,
    threadId: 'thread',
    threadRevision: 2,
    expectedRevision: 1,
  }]);
});

test('a stale renderer checkpoint cannot erase a thread created by another client', (t) => {
  fixture(t);
  const rendererBase = conversations.save({
    threads: [{ id: 'desktop', title: 'Desktop', projectId: 'project', createdAt: 1, messages: [] }],
    activeThreadId: 'desktop',
    pinned: [],
    drafts: {},
  });
  const hostRevision = conversations.snapshot().revision;
  conversations.createThread({
    id: 'phone',
    projectId: 'project',
    title: 'Created from phone',
    createdAt: 2,
  }, hostRevision);

  const conflicts: conversations.ConversationChange[] = [];
  const unsubscribe = conversations.subscribe((change) => {
    if (change.kind === 'conflict') conflicts.push(change);
  });
  t.after(unsubscribe);

  const saved = conversations.save({
    ...rendererBase,
    threads: rendererBase.threads.map((thread) => ({ ...thread, title: 'Edited on desktop' })),
  });
  const result = conversations.snapshot();

  assert.deepEqual(result.threads.map((thread) => thread.id).sort(), ['desktop', 'phone']);
  assert.equal(result.threads.find((thread) => thread.id === 'desktop')?.title, 'Edited on desktop');
  assert.equal(result.threads.find((thread) => thread.id === 'phone')?.title, 'Created from phone');
  assert.equal(saved.revision, result.revision);
  assert.ok(conflicts.some((change) =>
    change.threadId === undefined && change.expectedRevision === rendererBase.revision
  ));
});

test('checkpoints distinguish transcript updates from chat renames, moves and removals', (t) => {
  fixture(t);
  const changes: conversations.ConversationChange[] = [];
  t.after(conversations.subscribe((change) => changes.push(change)));
  const thread = { id: 'chat', title: 'Draft', createdAt: 1, projectId: 'inbox', messages: [] };
  let saved = conversations.save({ threads: [thread], activeThreadId: 'chat' });
  assert.equal(changes.at(-1)?.chatCatalogChanged, true);

  saved = conversations.save({
    ...saved,
    threads: [{ ...saved.threads[0], messages: [{ id: 'reply', role: 'assistant', content: 'Hello', meta: { createdAt: 2 } }] }],
    drafts: { chat: { text: 'next prompt', attachments: [] } },
  });
  assert.equal(changes.at(-1)?.kind, 'replace');
  assert.equal(changes.at(-1)?.chatCatalogChanged, undefined);
  assert.equal(changes.at(-1)?.removedThreadIds, undefined);

  saved = conversations.save({ ...saved, threads: [{ ...saved.threads[0], title: 'Renamed' }] });
  assert.equal(changes.at(-1)?.chatCatalogChanged, true);
  saved = conversations.save({ ...saved, threads: [{ ...saved.threads[0], directory: '/workspace/new' }] });
  assert.equal(changes.at(-1)?.chatCatalogChanged, true);
  conversations.save({ ...saved, threads: [] });
  assert.equal(changes.at(-1)?.chatCatalogChanged, true);
  assert.deepEqual(changes.at(-1)?.removedThreadIds, ['chat']);
});

test('checkpoint receipts preserve durability and conflict revisions without echoing transcript data', (t) => {
  const path = fixture(t);
  const directory = '/workspace/selected';
  const thread = { id: 'chat', title: 'Draft', createdAt: 1, directory, messages: [
    { id: 'reply', role: 'assistant', content: 'Synthetic transcript', meta: { createdAt: 2 } },
  ] };
  const first = conversations.checkpoint({
    threads: [thread], activeThreadId: 'chat', drafts: { chat: { text: 'private draft', attachments: [] } },
  });
  assert.deepEqual(first, { revision: 1, threads: [{ id: 'chat', revision: 1, directory }] });
  conversations.useStorePath(path);
  assert.deepEqual(conversations.checkpointReceipt(), first);
  const original = conversations.load();
  const bound = conversations.bindWorkspace('chat', { path: directory, confirmed: true });
  const current = conversations.checkpoint({ ...original, threads: [{ ...original.threads[0], title: 'Stale overwrite' }] });
  assert.equal(current.revision, first.revision + 1);
  assert.deepEqual(current.threads, [{ id: 'chat', revision: bound.revision, directory, workspaceBinding: { path: directory, confirmed: true } }]);
  current.threads[0].workspaceBinding!.confirmed = false;
  const restored = conversations.load();
  assert.equal(restored.threads[0].title, 'Draft');
  assert.deepEqual(restored.threads[0].workspaceBinding, { path: directory, confirmed: true });
  assert.deepEqual(restored.threads[0].messages, thread.messages);
  assert.equal(restored.drafts.chat.text, 'private draft');
});

test('voice input provenance and normalized bounded guidance survive durable renderer checkpoints', (t) => {
  const path = fixture(t);
  const guidance = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `Spoken ${id}.`, at: 5, contentOffset: 3, status: 'delivered', ...extra });
  conversations.save({
    threads: [{ id: 'voice-thread', title: 'Voice', projectId: 'inbox', createdAt: 1, messages: [
      { id: 'spoken-request', role: 'user', content: 'Please code.', meta: { createdAt: 2, inputSource: 'voice' } },
      { id: 'voice-answer', role: 'assistant', content: 'Working.Done.', meta: { createdAt: 3, inputSource: 'unknown', voiceGuidance: [
        guidance('delivered', { contentOffset: 3.8 }), guidance('queued', { status: 'queued' }), guidance('undelivered', { status: 'undelivered' }),
        guidance('normalized', { at: NaN, contentOffset: -10 }),
        guidance('bad id'), guidance('bad-status', { status: 'approved' }), guidance('empty', { text: '' }), guidance('too-long', { text: 'x'.repeat(4001) }),
      ] } },
      { id: 'bounded-answer', role: 'assistant', content: 'Done.', meta: { createdAt: 4,
        voiceGuidance: Array.from({ length: 300 }, (_, index) => guidance(`bounded-${index}`)) } },
    ] }],
    activeThreadId: 'voice-thread', pinned: [], drafts: {},
  });
  const persisted = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(persisted.threads[0].messages[0].meta.inputSource, 'voice');
  conversations.useStorePath(path); // Drop the in-process cache and exercise actual disk restoration.
  const thread = conversations.snapshot().threads.find((entry) => entry.id === 'voice-thread')!;
  assert.equal(thread.messages[0].meta.inputSource, 'voice');
  assert.equal(thread.messages[1].meta.inputSource, undefined);
  assert.deepEqual(thread.messages[1].meta.voiceGuidance?.map(({ id, status }) => [id, status]), [
    ['delivered', 'delivered'], ['queued', 'queued'], ['undelivered', 'undelivered'], ['normalized', 'delivered'],
  ]);
  assert.equal(thread.messages[1].meta.voiceGuidance?.[0].contentOffset, 3);
  assert.equal(thread.messages[1].meta.voiceGuidance?.[3].contentOffset, 0);
  assert.equal(thread.messages[1].meta.voiceGuidance?.[3].at, 0);
  assert.equal(thread.messages[2].meta.voiceGuidance?.length, 256);
  assert.equal(thread.messages[2].meta.voiceGuidance?.[255].id, 'bounded-255');
  const metadata = new Map(thread.messages.map((message) => [message.id, message.meta.voiceGuidance ?? []]));
  assert.equal(metadata.get('voice-answer')?.filter((entry) => entry.status === 'delivered').length, 2,
    'main history fallback can read acknowledged notes without treating queued speech as delivered');
});

/**
 * The streaming path sends one thread, not the store.
 *
 * `load()` shipped every thread so the renderer could read one of them, and the IPC clone of
 * that payload was the main thread's biggest cost during a reply — felt as the window freezing
 * while typing. `loadThread` must keep the renderer-facing shape exactly, so the consumer that
 * does `stored.threads.find(...)` cannot tell the difference, while carrying only what it reads.
 */
test('loadThread carries one thread in the same shape as load', (t) => {
  fixture(t);
  const first = conversations.createThread({ id: 'first', projectId: 'inbox', createdAt: 1 }, 0);
  const second = conversations.createThread({ id: 'second', projectId: 'inbox', createdAt: 2 }, first.revision);

  const whole = conversations.load();
  const one = conversations.loadThread(second.id);

  assert.equal(whole.threads.length, 2);
  assert.equal(one.threads.length, 1, 'only the thread asked for');
  assert.equal(one.threads[0].id, second.id);
  // Same shape: every key load() produces, and an identical thread body.
  assert.deepEqual(Object.keys(one).sort(), Object.keys(whole).sort());
  assert.deepEqual(one.threads[0], whole.threads.find((thread) => thread.id === second.id));
  // The fields the renderer reads alongside the thread travel too.
  assert.equal(one.revision, whole.revision);
  assert.deepEqual(one.pinned, whole.pinned);
  assert.equal(one.activeThreadId, whole.activeThreadId);
  assert.ok(!one.threads.some((thread) => thread.id === first.id), 'no other thread rides along');
});

test('loadThread on an unknown thread yields no threads rather than throwing', (t) => {
  fixture(t);
  conversations.createThread({ id: 'only', projectId: 'inbox', createdAt: 1 }, 0);
  const payload = conversations.loadThread('not-a-thread');
  assert.deepEqual(payload.threads, []);
  assert.equal(typeof payload.revision, 'number');
});

test('threadIds lists every thread without cloning the store', (t) => {
  fixture(t);
  const a = conversations.createThread({ id: 'a', projectId: 'inbox', createdAt: 1 }, 0);
  const b = conversations.createThread({ id: 'b', projectId: 'inbox', createdAt: 2 }, a.revision);
  assert.deepEqual([...conversations.threadIds()].sort(), [a.id, b.id].sort());
});

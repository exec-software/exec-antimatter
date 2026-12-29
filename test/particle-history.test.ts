import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UNGROUPED_PROJECT } from '../src/api/sidebar';
import { visibleRequestMessages } from '../src/api/requestMessages';
import * as conversations from '../src/main/conversations';
import { startParticleHistory } from '../src/main/particleHistory';

test('Particle shares revisioned chat history through an authenticated desktop host', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-particle-history-'));
  const path = join(root, 'conversations.json');
  const discoveryDirectory = join(root, 'discovery');
  const discovery = join(discoveryDirectory, 'particle-history.json');
  const previous = conversations.location();
  conversations.useStorePath(path);
  t.after(() => {
    conversations.useStorePath(previous);
    rmSync(root, { recursive: true, force: true });
  });
  const desktopCheckpoint = conversations.save({ activeThreadId: 'desktop', pinned: [], drafts: { desktop: { text: 'private draft', attachments: [] } }, threads: [{
    id: 'desktop', title: 'Desktop chat', createdAt: 10, directory: '/private/workspace', providerId: 'desktop-provider', modelId: 'desktop-model',
    messages: [
      { id: 'system', role: 'system', content: 'private system prompt' },
      { id: 'user', role: 'user', content: 'Hello', attachments: [{ id: 'file', name: 'private filename', size: 1, content: 'private attachment' }] },
      { id: 'answer', role: 'assistant', content: 'Hi', meta: { tools: [{
        callId: 'tool', requestId: 'run', serverName: 'server', toolName: 'tool', tier: 'read', status: 'done', args: 'private arguments',
      }] } },
    ],
  }] });
  const desktop = desktopCheckpoint.threads[0];
  let busy = true;
  const workspace = { path: root, confirmed: true };
  const changes: conversations.ConversationChange[] = [];
  t.after(conversations.subscribe((change) => changes.push(change)));
  const history = await startParticleHistory({ discoveryDirectory, defaultWorkspace: () => workspace, canWrite: (id) => id !== 'desktop' || !busy });
  t.after(history.stop);
  if (process.platform !== 'win32') assert.equal(statSync(discovery).mode & 0o777, 0o600);
  const { version, port, token } = JSON.parse(readFileSync(discovery, 'utf8'));
  assert.equal(version, 1);
  assert.match(token, /^[0-9a-f]{64}$/);
  const base = `http://127.0.0.1:${port}/v1/chats`;
  const authorization = `Bearer ${token}`;
  const get = (path = '') => fetch(base + path, { headers: { authorization } });
  const post = (path: string, body: unknown) => fetch(base + path, {
    method: 'POST', headers: { authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  const unauthorized = await fetch(base);
  assert.equal(unauthorized.status, 401);
  assert.equal(typeof (await unauthorized.json()).error.message, 'string');
  assert.equal((await fetch(base, { headers: { authorization, origin: 'http://example.test' } })).status, 401);
  assert.deepEqual(await (await get()).json(), { activeThreadId: 'desktop', chats: [{
    id: 'desktop', title: 'Desktop chat', revision: desktop.revision, updatedAt: 10, interrupted: false,
  }] });
  assert.deepEqual(await (await get('/desktop')).json(), {
    id: 'desktop', title: 'Desktop chat', revision: desktop.revision, updatedAt: 10, interrupted: false,
    messages: [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Hi' }],
  });
  assert.equal((await get('/missing')).status, 404);

  const interrupted = { revision: desktop.revision, user: 'Second question', assistant: '', interrupted: true, model: 'terminal-model' };
  assert.equal((await post('/desktop/turn', interrupted)).status, 409);
  busy = false;
  assert.equal((await post('/desktop/turn', { ...interrupted, revision: 800 })).status, 409);
  assert.equal((await post('/desktop/turn', { ...interrupted, interrupted: false })).status, 400);
  assert.equal(changes.length, 0);

  const stopped = await post('/desktop/turn', interrupted);
  assert.equal(stopped.status, 200);
  const first = await stopped.json();
  assert.equal(first.revision, desktop.revision! + 1);
  assert.equal(first.interrupted, true);
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0], { kind: 'particle-turn', revision: 2, threadId: 'desktop', threadRevision: first.revision });
  conversations.useStorePath(path);
  const restored = conversations.snapshot();
  assert.equal(restored.threads[0].providerId, 'desktop-provider');
  assert.equal(restored.threads[0].modelId, 'desktop-model');
  assert.equal(restored.threads[0].messages[1].attachments?.[0]?.content, 'private attachment');
  assert.equal(restored.threads[0].messages[2].meta.tools?.[0]?.args, 'private arguments');
  assert.equal(restored.threads[0].messages[4].meta.interrupted, true);
  assert.equal(restored.threads[0].messages[4].meta.modelId, 'terminal-model');
  assert.equal(restored.drafts.desktop.text, 'private draft');
  assert.equal(visibleRequestMessages(restored.threads[0].messages).some((message) => message.role === 'assistant' && !message.content), false);
  assert.equal(conversations.remoteProjection('desktop').threads[0].messages.some((message) => message.role === 'assistant' && !message.content), false);
  assert.equal((await (await get('/desktop')).json()).interrupted, true);

  const resumed = await post('/desktop/turn', { revision: first.revision, user: 'Continue', assistant: 'Finished answer' });
  assert.equal(resumed.status, 200);
  assert.equal((await resumed.json()).interrupted, false);

  const created = await post('', { user: 'A new question', assistant: 'New answer' });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const shared = conversations.snapshot().threads.find((thread) => thread.id === id);
  assert.equal(shared?.title, 'A new question');
  assert.equal(shared?.projectId, UNGROUPED_PROJECT);
  assert.deepEqual(shared?.workspaceBinding, workspace);
  assert.equal(shared?.messages[1].content, 'New answer');
  assert.equal(changes[2].chatCatalogChanged, true);
  assert.equal((await (await get()).json()).chats[0].id, id);

  conversations.save(desktopCheckpoint);
  const afterCheckpoint = (await (await get('/desktop')).json()).messages;
  assert.equal(afterCheckpoint.at(-1).content, 'Finished answer');
  assert.equal((await get(`/${id}`)).status, 200);

  history.stop();
  assert.equal(existsSync(discovery), false);
});

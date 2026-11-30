import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { audioEditorTools } from '../mcp/tools/audioEditor';
import { AudioDocumentStore } from '../src/main/audioDocuments';
import { audioEditorToolHandler } from '../src/main/audioEditorTools';
import { allowedUnattended, decide, isTrustedTool, tierOf } from '../src/main/toolPolicy';
import { defaultAudioProfiles, type AudioGenerationRequest, type AudioGenerationState } from '../src/api/audioGeneration';
import { newAudioTrack } from '../src/api/audioEditor';

function setup(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-audio-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AudioDocumentStore(root);
  const document = store.create({ title: 'Shared session' }).document;
  let open = true;
  let openId: string | null = document.id;
  const state: AudioGenerationState = { profiles: defaultAudioProfiles(), jobs: [] };
  const started: AudioGenerationRequest[] = [];
  const cancelled: string[] = [];
  const handler = audioEditorToolHandler({ assertOpen: () => { if (!open) { throw new Error('Audio universe is not open.'); } },
    openDocumentId: () => openId, read: (id) => store.read(id), edit: (id, revision, edits) => store.edit(id, revision, edits),
    undo: (id, revision) => store.undo(id, revision), redo: (id, revision) => store.redo(id, revision),
    generation: { state: () => state, start: (request) => { started.push(request); return state; },
      cancel: (id) => { cancelled.push(id); return state; } },
  });
  return { store, document, handler, state, started, cancelled,
    setOpen: (value: boolean) => { open = value; }, setId: (value: string | null) => { openId = value; } };
}

test('agent and person share revision-checked atomic audio edits and undo history', async (t) => {
  const h = setup(t); const before = JSON.parse(await h.handler('audio_editor_read', {}));
  const edited = JSON.parse(await h.handler('audio_editor_edit', { expectedDocumentId: h.document.id, revision: before.document.revision,
    edits: [{ op: 'set-document', title: 'Agent session', tempo: 90 }, { op: 'add-track', track: newAudioTrack('voice', 'Voice') }] }));
  assert.equal(edited.document.title, 'Agent session'); assert.equal(edited.document.tracks.length, 2);
  const undone = JSON.parse(await h.handler('audio_editor_history', { expectedDocumentId: h.document.id, revision: edited.document.revision, direction: 'undo' }));
  assert.equal(undone.document.title, 'Shared session'); assert.equal(undone.document.tracks.length, 1);
  const redone = JSON.parse(await h.handler('audio_editor_history', { expectedDocumentId: h.document.id, revision: undone.document.revision, direction: 'redo' }));
  assert.equal(redone.document.tracks[1].name, 'Voice');
  await assert.rejects(() => h.handler('audio_editor_edit', { expectedDocumentId: h.document.id, revision: 0,
    edits: [{ op: 'set-document', title: 'Stale' }] }), /changed in another/);
  assert.equal(h.store.read(h.document.id).document.title, 'Agent session');
});

test('delayed edits, history and generation cannot target a different session at the same revision', async (t) => {
  const h = setup(t); const second = h.store.create({ title: 'Second' }).document; h.setId(second.id);
  assert.equal(h.document.revision, second.revision);
  for (const [name, args] of [
    ['audio_editor_edit', { expectedDocumentId: h.document.id, revision: 0, edits: [{ op: 'set-document', title: 'Wrong' }] }],
    ['audio_editor_history', { expectedDocumentId: h.document.id, revision: 0, direction: 'undo' }],
    ['audio_editor_generate', { expectedDocumentId: h.document.id, kind: 'music', trackId: 'track-1', start: 0, prompt: 'Wrong' }],
    ['audio_editor_edit', { revision: 0, edits: [{ op: 'set-document', title: 'No identity' }] }],
  ] as [string, Record<string, unknown>][]) { await assert.rejects(() => h.handler(name, args), /session changed|identity/); }
  assert.equal(h.started.length, 0); assert.equal(h.store.read(second.id).document.title, 'Second');
  h.setOpen(false); await assert.rejects(() => h.handler('audio_editor_read', {}), /not open/);
  h.setOpen(true); h.setId(null); await assert.rejects(() => h.handler('audio_editor_read', {}), /Open or create/);
});

test('generation status and cancellation expose only the current session, with bounded prompt text', async (t) => {
  const h = setup(t);
  for (const [index, documentId] of [h.document.id, 'other-document'].entries()) {
    h.state.jobs.push({ id: `job-${index}`, request: { documentId, kind: 'music', trackId: 'track-1', start: 0,
      prompt: 'a'.repeat(4000), lyrics: 'private lyrics' }, profile: h.state.profiles.music, state: 'running', phase: 'queued',
      progress: 0, createdAt: new Date().toISOString() });
  }
  const status = JSON.parse(await h.handler('audio_editor_generation_status', {}));
  assert.deepEqual(status.jobs.map((job: { id: string }) => job.id), ['job-0']);
  assert.equal(status.jobs[0].request.prompt.length, 320); assert.equal(status.jobs[0].request.lyrics, undefined);
  await assert.rejects(() => h.handler('audio_editor_cancel_generation', { id: 'job-1' }), /belongs/);
  await h.handler('audio_editor_cancel_generation', { id: 'job-0' }); assert.deepEqual(h.cancelled, ['job-0']);
  await h.handler('audio_editor_generate', { expectedDocumentId: h.document.id, kind: 'effects', trackId: 'track-1', start: 5, prompt: 'Rain' });
  assert.equal(h.started[0].documentId, h.document.id); assert.equal(h.started[0].start, 5);
  await assert.rejects(() => h.handler('audio_editor_read', { offset: -1 }), /pagination/);
  await assert.rejects(() => h.handler('audio_editor_read', { limit: 33 }), /pagination/);
});

test('Audio tools enforce trusted ownership, read/ask/full access, and refuse unattended invocation', () => {
  for (const tool of audioEditorTools) {
    const read = ['audio_editor_read', 'audio_editor_generation_status'].includes(tool.name);
    assert.equal(isTrustedTool(tool.name, 'antimatter'), true); assert.equal(isTrustedTool(tool.name, 'beholder.audio'), false);
    assert.equal(tierOf(tool.name, 'antimatter'), read ? 'read' : 'write'); assert.equal(allowedUnattended(tool.name, 'antimatter'), false);
    for (const mode of ['read', 'ask', 'full'] as const) {
      assert.equal(decide(tool.name, { mode, serverId: 'antimatter', workspaceConfirmed: false }),
        read ? 'allow' : mode === 'read' ? 'deny' : mode === 'ask' ? 'ask' : 'allow');
      assert.equal(decide(tool.name, { mode, serverId: 'untrusted', workspaceConfirmed: true }), 'deny');
    }
  }
});

test('MCP declarations cannot mutate audio outside the application', async () => {
  for (const tool of audioEditorTools) { await assert.rejects(() => tool.run({}), /Antimatter application/); }
  const edit = audioEditorTools.find((tool) => tool.name === 'audio_editor_edit')!;
  assert.match(edit.description, /source offsets/); assert.match(edit.description, /outside an active fade/);
});

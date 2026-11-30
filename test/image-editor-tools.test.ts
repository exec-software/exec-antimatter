import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { imageEditorTools } from '../mcp/tools/imageEditor';
import { ImageDocumentStore } from '../src/main/imageDocuments';
import { imageEditorToolHandler } from '../src/main/imageEditorTools';
import { allowedUnattended, decide, isTrustedTool, tierOf } from '../src/main/toolPolicy';
import { defaultImageProfile } from '../src/api/imageGeneration';

function setup(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-image-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new ImageDocumentStore(root);
  const document = store.create({ title: 'Shared document', width: 512, height: 512 }).document;
  let open = true;
  let openId: string | null = document.id;
  const handler = imageEditorToolHandler({
    assertOpen: () => { if (!open) { throw new Error('Image universe is not open.'); } },
    openDocumentId: () => openId,
    read: (id) => store.read(id), edit: (id, revision, edits) => store.edit(id, revision, edits),
    undo: (id, revision) => store.undo(id, revision), redo: (id, revision) => store.redo(id, revision),
  });
  return { store, document, handler, setOpen: (value: boolean) => { open = value; }, setId: (value: string | null) => { openId = value; } };
}

test('agent reads and edits the open document with shared revisions and undo history', async (t) => {
  const h = setup(t);
  const read = JSON.parse(await h.handler('image_editor_read', {}));
  assert.equal(read.document.title, 'Shared document');
  const result = JSON.parse(await h.handler('image_editor_edit', { expectedDocumentId: read.document.id, revision: read.document.revision, edits: [
    { op: 'set-document', title: 'Agent edit' },
    { op: 'add-stroke', layerId: 'layer-1', stroke: { id: 'agent-stroke', tool: 'brush', color: '#ff0000', size: 8,
      opacity: 1, points: [{ x: 10, y: 12 }, { x: 20, y: 24, pressure: 0.5 }] } },
  ] }));
  assert.equal(result.document.title, 'Agent edit');
  assert.equal(result.document.layers[0].strokeCount, 1);
  assert.equal(result.document.layers[0].strokes, undefined, 'large point arrays are not sent back to the model');
  const undone = JSON.parse(await h.handler('image_editor_history', { expectedDocumentId: h.document.id, revision: result.document.revision, direction: 'undo' }));
  assert.equal(undone.document.title, 'Shared document');
  assert.equal(undone.document.layers[0].strokeCount, 0);
  const redone = JSON.parse(await h.handler('image_editor_history', { expectedDocumentId: h.document.id, revision: undone.document.revision, direction: 'redo' }));
  assert.equal(redone.document.title, 'Agent edit');
});

test('agent edits cannot overwrite a newer person edit or target an arbitrary document', async (t) => {
  const h = setup(t);
  const other = h.store.create({ title: 'Other' }).document;
  h.store.edit(h.document.id, 0, [{ op: 'set-document', title: 'Person edit' }]);
  await assert.rejects(() => h.handler('image_editor_edit', { expectedDocumentId: h.document.id, revision: 0,
    edits: [{ op: 'set-document', title: 'Stale model edit' }] }), /changed in another/);
  assert.equal(h.store.read(other.id).document.title, 'Other');
  assert.equal(h.store.read(h.document.id).document.title, 'Person edit');
  h.setOpen(false);
  await assert.rejects(() => h.handler('image_editor_read', {}), /not open/);
  h.setOpen(true); h.setId(null);
  await assert.rejects(() => h.handler('image_editor_read', {}), /Open or create/);
});

test('switching images rejects a delayed mutation even when both documents have the same revision', async (t) => {
  const h = setup(t);
  const read = JSON.parse(await h.handler('image_editor_read', {}));
  const second = h.store.create({ title: 'Second image' }).document;
  assert.equal(second.revision, read.document.revision);
  h.setId(second.id);
  for (const [name, args] of [
    ['image_editor_edit', { expectedDocumentId: read.document.id, revision: 0, edits: [{ op: 'set-document', title: 'Wrong target' }] }],
    ['image_editor_history', { expectedDocumentId: read.document.id, revision: 0, direction: 'undo' }],
    ['image_editor_generate', { expectedDocumentId: read.document.id, prompt: 'Wrong target' }],
    ['image_editor_edit', { revision: 0, edits: [{ op: 'set-document', title: 'Missing identity' }] }],
  ] as [string, Record<string, unknown>][]) {
    await assert.rejects(() => h.handler(name, args), /open image changed|identity was not supplied/);
  }
  assert.equal(h.store.read(h.document.id).document.title, 'Shared document');
  assert.equal(h.store.read(second.id).document.title, 'Second image');
});

test('large image layer reads are paginated and bounded without hiding revision or transforms', async (t) => {
  const h = setup(t);
  h.store.edit(h.document.id, 0, Array.from({ length: 64 }, (_, index) => ({ op: 'add-layer' as const,
    layer: { id: `text-${index}`, kind: 'text' as const, name: `Text ${index}`, visible: true, locked: false,
      opacity: 1, blendMode: 'normal' as const, x: index, y: 0, width: 100, height: 100, rotation: 0,
      text: '🔵'.repeat(8000), fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'normal' as const,
      color: '#ffffff', align: 'left' as const } })));
  const seen: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const response = await h.handler('image_editor_read', { offset, limit: 32 });
    assert.ok(Buffer.byteLength(response) < 24_000);
    const page = JSON.parse(response);
    assert.equal(page.document.revision, 1);
    assert.equal(page.totalLayerCount, 65);
    for (const layer of page.document.layers) {
      seen.push(layer.id);
      if (layer.kind === 'text') { assert.equal(layer.textTruncated, true); assert.equal(layer.textLength, 16000); }
    }
    assert.ok(page.document.layers.length > 0);
    offset = page.nextOffset;
  }
  assert.equal(seen.length, 65);
  assert.equal(new Set(seen).size, 65);
  await assert.rejects(() => h.handler('image_editor_read', { offset: -1 }), /pagination/);
});

test('generation status and cancellation are limited to the open image', async () => {
  const cancelled: string[] = [];
  const started: string[] = [];
  const profile = defaultImageProfile();
  const jobs = ['image-open', 'image-other'].map((documentId, index) => ({ id: `job-${index}`, documentId,
    prompt: 'Test', profile, state: 'running' as const, phase: 'queued', progress: 0, createdAt: new Date().toISOString() }));
  const handler = imageEditorToolHandler({ assertOpen() {}, openDocumentId: () => 'image-open',
    read: () => { throw new Error('Unused'); }, edit: () => { throw new Error('Unused'); },
    undo: () => { throw new Error('Unused'); }, redo: () => { throw new Error('Unused'); },
    generation: { state: () => ({ profile, jobs }), start: (request) => { started.push(request.documentId); return { profile, jobs }; },
      cancel: (id) => { cancelled.push(id); return { profile, jobs }; } },
  });
  const status = JSON.parse(await handler('image_editor_generation_status', {}));
  assert.deepEqual(status.jobs.map((job: { id: string }) => job.id), ['job-0']);
  await assert.rejects(() => handler('image_editor_cancel_generation', { id: 'job-1' }), /belongs/);
  await handler('image_editor_cancel_generation', { id: 'job-0' });
  assert.deepEqual(cancelled, ['job-0']);
  await assert.rejects(() => handler('image_editor_generate', { expectedDocumentId: 'image-other', prompt: 'Wrong document' }), /open image changed/);
  await handler('image_editor_generate', { expectedDocumentId: 'image-open', prompt: 'Generate' });
  assert.deepEqual(started, ['image-open']);
});

test('Image tools are trusted only from Antimatter and never granted unattended access', () => {
  for (const tool of imageEditorTools) {
    const read = tool.name === 'image_editor_read' || tool.name === 'image_editor_generation_status';
    assert.equal(isTrustedTool(tool.name, 'antimatter'), true);
    assert.equal(isTrustedTool(tool.name, 'beholder.image'), false);
    assert.equal(tierOf(tool.name, 'antimatter'), read ? 'read' : 'write');
    assert.equal(allowedUnattended(tool.name, 'antimatter'), false);
    for (const mode of ['read', 'ask', 'full'] as const) {
      assert.equal(decide(tool.name, { mode, serverId: 'antimatter', workspaceConfirmed: false }),
        read ? 'allow' : mode === 'read' ? 'deny' : mode === 'ask' ? 'ask' : 'allow');
      assert.equal(decide(tool.name, { mode, serverId: 'untrusted', workspaceConfirmed: true }), 'deny');
    }
  }
});

test('MCP declarations document the stroke contract and cannot run mutations outside the app', async () => {
  const edit = imageEditorTools.find((tool) => tool.name === 'image_editor_edit')!;
  assert.match(edit.description, /points:\[\{x,y,pressure\?\}\]/);
  await assert.rejects(() => edit.run({ revision: 0, edits: [] }), /Antimatter application/);
});

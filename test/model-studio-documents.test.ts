import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyModelEdits, defaultShader, emptyModelDocument, modelStatistics, newMesh, validateModelDocument,
  type MeshStats, type ModelDocument, type ModelEdit,
} from '../src/api/modelStudio';
import { ModelDocumentStore, inspectMeshBytes } from '../src/main/modelDocuments';

/** A minimal, valid binary glTF: the 12-byte header with a length that matches the file. */
function glb(payload = 'padding!'): Uint8Array {
  const body = Buffer.from(payload.padEnd(8, ' '));
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);
  return new Uint8Array(Buffer.concat([header, body]));
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCGkAAAAASUVORK5CYII=',
  'base64',
);

const stats = (over: Partial<MeshStats> = {}): MeshStats => ({
  vertices: 1200, triangles: 400, submeshes: 1, uvSets: 1,
  hasNormals: true, hasTangents: false, hasSkin: false,
  bounds: { min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } },
  ...over,
});

const sample = (): ModelDocument => emptyModelDocument('model-test', { title: 'Test prop' });

/** Asset ids are content hashes, so the contract tests use well-formed ones that resolve to nothing. */
const ASSET_A = `asset-${'a'.repeat(64)}.glb`;
const ASSET_B = `asset-${'b'.repeat(64)}.glb`;
const ASSET_R = `asset-${'c'.repeat(64)}.png`;

function fixture(t: test.TestContext): { store: ModelDocumentStore; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-model-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, store: new ModelDocumentStore(root) };
}

// ---------------------------------------------------------------------------- the contract

test('a new document ships a shader and a material so a texture pass has somewhere to land', () => {
  const document = sample();
  assert.equal(document.shaders.length, 1);
  assert.equal(document.materials.length, 1);
  assert.equal(document.materials[0].shaderId, document.shaders[0].id);
  assert.deepEqual(document.meshes, []);
  assert.equal(document.revision, 0);
});

test('edits are applied as one transaction and never mutate the document they came from', () => {
  const before = sample();
  const after = applyModelEdits(before, [
    { op: 'add-mesh', mesh: newMesh('mesh-1', 'Body', 'glb', ASSET_A, stats()) },
    { op: 'set-document', title: 'Lantern' },
  ]);
  assert.equal(before.meshes.length, 0, 'the previous snapshot is untouched');
  assert.equal(before.title, 'Test prop');
  assert.equal(after.meshes.length, 1);
  assert.equal(after.title, 'Lantern');
  assert.equal(after.revision, 1);
});

test('a batch that would leave a dangling reference is refused whole', () => {
  let document = applyModelEdits(sample(), [
    { op: 'add-mesh', mesh: { ...newMesh('mesh-1', 'Body', 'glb', ASSET_A, stats()), materialId: 'material-default' } },
  ]);
  // The last shader cannot go at all: a material has to have one, so the count is checked before
  // anything else and its message is the accurate one.
  assert.throws(() => applyModelEdits(document, [{ op: 'remove-shader', shaderId: 'shader-standard' }]), /keeps at least one shader/);

  // With somewhere else for the material to point, the refusal becomes about the reference.
  document = applyModelEdits(document, [{ op: 'add-shader', shader: { ...defaultShader(), id: 'shader-toon', name: 'Toon', kind: 'toon' } }]);
  assert.throws(() => applyModelEdits(document, [{ op: 'remove-shader', shaderId: 'shader-standard' }]), /still used by/);

  // Applying the other shader first is the edit that was actually intended, and then it goes.
  document = applyModelEdits(document, [{ op: 'apply-shader', materialId: 'material-default', shaderId: 'shader-toon' }]);
  document = applyModelEdits(document, [{ op: 'remove-shader', shaderId: 'shader-standard' }]);
  assert.deepEqual(document.shaders.map((shader) => shader.id), ['shader-toon']);

  // Removing the material a mesh uses is legal: the mesh is unbound rather than left dangling.
  const unbound = applyModelEdits(document, [{
    op: 'add-material',
    material: { ...document.materials[0], id: 'material-second', name: 'Second' },
  }]);
  const removed = applyModelEdits(unbound, [{ op: 'remove-material', materialId: 'material-default' }]);
  assert.equal(removed.meshes[0].materialId, null);
});

test('a texture may only be bound to the channel it was created for', () => {
  const document = applyModelEdits(sample(), [{
    op: 'add-texture',
    texture: {
      id: 'tex-rough', name: 'Roughness', assetId: ASSET_R, slot: 'roughness',
      width: 1024, height: 1024, colorSpace: 'linear', source: null,
    },
  }]);
  assert.throws(
    () => applyModelEdits(document, [{ op: 'bind-texture', materialId: 'material-default', slot: 'baseColor', textureId: 'tex-rough' }]),
    /is a roughness map and cannot be bound to baseColor/,
  );
  const bound = applyModelEdits(document, [{ op: 'bind-texture', materialId: 'material-default', slot: 'roughness', textureId: 'tex-rough' }]);
  assert.equal(bound.materials[0].maps.roughness, 'tex-rough');
});

test('removing a texture unbinds it everywhere rather than leaving a broken map', () => {
  let document = applyModelEdits(sample(), [{
    op: 'add-texture',
    texture: { id: 'tex-base', name: 'Base', assetId: ASSET_R, slot: 'baseColor', width: 512, height: 512, colorSpace: 'srgb', source: null },
  }]);
  document = applyModelEdits(document, [{ op: 'bind-texture', materialId: 'material-default', slot: 'baseColor', textureId: 'tex-base' }]);
  assert.equal(document.materials[0].maps.baseColor, 'tex-base');
  document = applyModelEdits(document, [{ op: 'remove-texture', textureId: 'tex-base' }]);
  assert.equal(document.materials[0].maps.baseColor, undefined);
  assert.equal(document.textures.length, 0);
});

test('removing a mesh takes the notes anchored to it, which would otherwise fail validation', () => {
  let document = applyModelEdits(sample(), [
    { op: 'add-mesh', mesh: newMesh('mesh-1', 'Body', 'glb', ASSET_A, stats()) },
  ]);
  document = applyModelEdits(document, [{
    op: 'add-note',
    note: {
      id: 'note-1', body: 'The hinge is backwards.', author: 'atoma',
      createdAt: new Date().toISOString(), anchor: { meshId: 'mesh-1', point: null }, resolved: false,
    },
  }]);
  assert.equal(document.notes.length, 1);
  const removed = applyModelEdits(document, [{ op: 'remove-mesh', meshId: 'mesh-1' }]);
  assert.equal(removed.notes.length, 0);
  assert.doesNotThrow(() => validateModelDocument(removed));
});

test('a locked mesh refuses edits from any caller', () => {
  const document = applyModelEdits(sample(), [
    { op: 'add-mesh', mesh: { ...newMesh('mesh-1', 'Body', 'glb', ASSET_A, stats()), locked: true } },
  ]);
  assert.throws(() => applyModelEdits(document, [{ op: 'update-mesh', meshId: 'mesh-1', patch: { name: 'Other' } }]), /locked/);
  assert.throws(() => applyModelEdits(document, [{ op: 'remove-mesh', meshId: 'mesh-1' }]), /locked/);
});

test('a custom shader is the only kind allowed to carry source', () => {
  assert.throws(() => applyModelEdits(sample(), [{
    op: 'add-shader',
    shader: { ...defaultShader(), id: 'shader-bad', kind: 'toon', fragmentSource: 'void main(){}' },
  }]), /Only a custom shader/);
});

test('statistics measure what is drawn, and name what is missing', () => {
  let document = applyModelEdits(sample(), [
    { op: 'add-mesh', mesh: { ...newMesh('a', 'A', 'glb', ASSET_A, stats()), materialId: 'material-default' } },
    { op: 'add-mesh', mesh: { ...newMesh('b', 'B', 'glb', ASSET_B, stats({ triangles: 600, uvSets: 0, hasNormals: false })), visible: false } },
  ]);
  const measured = modelStatistics(document);
  assert.equal(measured.triangles, 1000, 'hidden geometry still counts against a budget');
  assert.equal(measured.visibleMeshes, 1);
  assert.equal(measured.meshesWithoutUvs, 1);
  assert.equal(measured.meshesWithoutNormals, 1);
  assert.equal(measured.missingMaps, 3, 'baseColor, normal and roughness are all unbound');
  // Scale and offset move the bounds; the visible mesh is 2 x 2 x 2 at the origin.
  assert.deepEqual(measured.bounds, { min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } });

  document = applyModelEdits(document, [{ op: 'update-mesh', meshId: 'a', patch: { scale: { x: 2, y: 2, z: 2 } } }]);
  assert.deepEqual(modelStatistics(document).bounds, { min: { x: -2, y: 0, z: -2 }, max: { x: 2, y: 4, z: 2 } });
});

// ---------------------------------------------------------------------------- the glb guard

test('a truncated glb is refused, because a cancelled bake leaves one behind', () => {
  const sound = glb();
  assert.doesNotThrow(() => inspectMeshBytes(sound, 'glb'));
  const truncated = sound.slice(0, sound.length - 4);
  assert.throws(() => inspectMeshBytes(truncated, 'glb'), /truncated or padded/);
  assert.throws(() => inspectMeshBytes(new Uint8Array(Buffer.from('not a model at all!!')), 'glb'), /not a binary glTF/);
});

// ---------------------------------------------------------------------------- the store

test('importing a mesh writes the asset under its own hash and links it to the document', (t) => {
  const { store, root } = fixture(t);
  const created = store.create({ title: 'Lantern' });
  const bytes = glb('lantern');
  const view = store.importMesh(created.document.id, created.document.revision, {
    name: 'lantern.glb', format: 'glb', bytes, stats: stats(),
  });
  assert.equal(view.document.meshes.length, 1);
  const expected = `asset-${createHash('sha256').update(bytes).digest('hex')}.glb`;
  assert.equal(view.document.meshes[0].assetId, expected);
  assert.ok(existsSync(join(root, 'assets', created.document.id, expected)));
  // Content addressing means the same bake twice is one copy on disk.
  const again = store.importMesh(view.document.id, view.document.revision, {
    name: 'lantern-copy.glb', format: 'glb', bytes, stats: stats(),
  });
  assert.equal(again.document.meshes.length, 2);
  assert.equal(readdirSync(join(root, 'assets', created.document.id)).length, 1);
});

test('a stale revision is refused so a tool call and the panel cannot overwrite each other', (t) => {
  const { store } = fixture(t);
  const created = store.create();
  const first = store.edit(created.document.id, created.document.revision, [{ op: 'set-document', title: 'One' }]);
  assert.equal(first.document.title, 'One');
  assert.throws(
    () => store.edit(created.document.id, created.document.revision, [{ op: 'set-document', title: 'Two' }]),
    /changed in another editor or agent turn/,
  );
});

test('undo and redo move through transactions and keep the asset references valid', (t) => {
  const { store } = fixture(t);
  const created = store.create();
  const imported = store.importMesh(created.document.id, created.document.revision, {
    name: 'a.glb', format: 'glb', bytes: glb('a'), stats: stats(),
  });
  assert.equal(imported.canUndo, true);
  const undone = store.undo(imported.document.id, imported.document.revision);
  assert.equal(undone.document.meshes.length, 0);
  assert.equal(undone.canRedo, true);
  const redone = store.redo(undone.document.id, undone.document.revision);
  assert.equal(redone.document.meshes.length, 1);
});

test('an asset nothing refers to is discarded, but one that history still holds is kept', (t) => {
  const { store, root } = fixture(t);
  const created = store.create();
  const imported = store.importMesh(created.document.id, created.document.revision, {
    name: 'a.glb', format: 'glb', bytes: glb('a'), stats: stats(),
  });
  const assets = join(root, 'assets', created.document.id);
  const removed = store.edit(imported.document.id, imported.document.revision, [{ op: 'remove-mesh', meshId: imported.document.meshes[0].id }]);
  assert.equal(removed.document.meshes.length, 0);
  // Still on disk: undo would bring the mesh back, and an undo that cannot find its geometry is
  // a worse outcome than a file that outlives its reference for a few transactions.
  assert.equal(readdirSync(assets).length, 1);
});

test('reading an asset checks it against the hash in its own name', (t) => {
  const { store, root } = fixture(t);
  const created = store.create();
  const imported = store.importMesh(created.document.id, created.document.revision, {
    name: 'a.glb', format: 'glb', bytes: glb('a'), stats: stats(),
  });
  const assetId = imported.document.meshes[0].assetId;
  assert.equal(store.readAsset(created.document.id, assetId).extension, 'glb');
  assert.throws(() => store.readAsset(created.document.id, `asset-${'f'.repeat(64)}.glb`), /does not belong to this model/);
  assert.throws(() => store.readAsset(created.document.id, '../../etc/passwd'), /Invalid model asset id/);
  writeFileSync(join(root, 'assets', created.document.id, assetId), glb('tampered'));
  assert.throws(() => store.readAsset(created.document.id, assetId), /has changed or is damaged/);
});

test('a texture import records the colour space its channel requires', (t) => {
  const { store } = fixture(t);
  const created = store.create();
  const base = store.importTexture(created.document.id, created.document.revision, {
    name: 'base.png', slot: 'baseColor', bytes: new Uint8Array(PNG), width: 1, height: 1,
  });
  assert.equal(base.document.textures[0].colorSpace, 'srgb');
  const normal = store.importTexture(base.document.id, base.document.revision, {
    name: 'normal.png', slot: 'normal', bytes: new Uint8Array(PNG), width: 1, height: 1,
  });
  // A normal map decoded as sRGB is the classic silent wrongness, so the slot decides and the
  // caller is not asked.
  assert.equal(normal.document.textures[1].colorSpace, 'linear');
});

test('removing a document removes its assets with it', (t) => {
  const { store, root } = fixture(t);
  const created = store.create();
  store.importMesh(created.document.id, created.document.revision, {
    name: 'a.glb', format: 'glb', bytes: glb('a'), stats: stats(),
  });
  assert.ok(existsSync(join(root, 'assets', created.document.id)));
  const remaining = store.remove(created.document.id);
  assert.deepEqual(remaining, []);
  assert.equal(existsSync(join(root, 'assets', created.document.id)), false);
});

test('an exported project round-trips the decisions and drops assets this machine would not have', (t) => {
  const { store } = fixture(t);
  const created = store.create({ title: 'Lantern' });
  const imported = store.importMesh(created.document.id, created.document.revision, {
    name: 'a.glb', format: 'glb', bytes: glb('a'), stats: stats(),
  });
  const json = store.exportDocument(imported.document.id);
  const reopened = store.importDocument(json);
  assert.notEqual(reopened.document.id, imported.document.id, 'importing never overwrites an existing document');
  assert.equal(reopened.document.title, 'Lantern');
  assert.equal(reopened.document.meshes.length, 0, 'geometry it cannot resolve is dropped, not imported broken');
  assert.equal(reopened.document.materials.length, 1);
  assert.deepEqual(reopened.document.materials[0].maps, {});
  assert.throws(() => store.importDocument('{"format":"something-else","version":1}'), /not an Antimatter model project/);
});

test('a document whose stored references do not resolve is reported rather than silently emptied', (t) => {
  const { store } = fixture(t);
  const created = store.create();
  // Edits are validated against the assets on disk, so an edit naming geometry that was never
  // stored is refused at the boundary rather than producing a document that cannot be drawn.
  assert.throws(
    () => store.edit(created.document.id, created.document.revision, [
      { op: 'add-mesh', mesh: newMesh('ghost', 'Ghost', 'glb', ASSET_A, stats()) } as ModelEdit,
    ]),
    /missing or invalid owned asset/,
  );
});

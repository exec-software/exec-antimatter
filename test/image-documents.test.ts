import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyImageEdits, emptyImageDocument, imageSize, newImageLayer, validateImageDocument,
  type ImageDocument, type ImageEdit, type ImagePaintLayer, type ImageRasterLayer,
} from '../src/api/imageEditor';
import { ImageDocumentStore, inspectImageDataUrl } from '../src/main/imageDocuments';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCGkAAAAASUVORK5CYII=';
const sample = (): ImageDocument => emptyImageDocument('image-test', { title: 'Test', width: 512, height: 512 });
const brush = (id = 'stroke-1') => ({ id, tool: 'brush' as const, color: '#ff8800', size: 12, opacity: 0.75,
  points: [{ x: 10, y: 10, pressure: 0.5 }, { x: 20, y: 24, pressure: 1 }] });

function fixture(t: test.TestContext): { store: ImageDocumentStore; root: string } {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-image-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, store: new ImageDocumentStore(root) };
}

test('paint and eraser strokes survive edits without mutating the previous snapshot', () => {
  const before = sample();
  const after = applyImageEdits(before, [
    { op: 'add-stroke', layerId: 'layer-1', stroke: brush() },
    { op: 'add-stroke', layerId: 'layer-1', stroke: { ...brush('erase'), tool: 'eraser' } },
  ]);
  assert.equal((before.layers[0] as ImagePaintLayer).strokes.length, 0);
  assert.deepEqual((after.layers[0] as ImagePaintLayer).strokes.map((stroke) => stroke.tool), ['brush', 'eraser']);
  assert.equal(after.revision, 1);
});

test('layer order, transforms and appearance are explicit and validated', () => {
  const shape = newImageLayer('shape', 'shape', 120, 80);
  const text = newImageLayer('text', 'text', 100, 50);
  let document = applyImageEdits(sample(), [
    { op: 'add-layer', layer: shape }, { op: 'add-layer', layer: text },
    { op: 'update-layer', layerId: 'shape', patch: { x: 40, y: 50, rotation: 90, opacity: 0.5, blendMode: 'multiply' } },
    { op: 'reorder-layer', layerId: 'shape', beforeId: 'layer-1' },
  ]);
  assert.deepEqual(document.layers.map((layer) => layer.id), ['shape', 'layer-1', 'text']);
  assert.equal(document.layers[0].blendMode, 'multiply');
  document = applyImageEdits(document, [{ op: 'reorder-layer', layerId: 'shape', beforeId: null }]);
  assert.deepEqual(document.layers.map((layer) => layer.id), ['layer-1', 'text', 'shape']);
  assert.throws(() => applyImageEdits(document, [{ op: 'update-layer', layerId: 'shape', patch: { opacity: 2 } }]), /opacity/);
});

test('locked layers protect content, transforms, deletion and ordering but can be unlocked', () => {
  const document = applyImageEdits(sample(), [{ op: 'update-layer', layerId: 'layer-1', patch: { locked: true } }]);
  for (const edit of [
    { op: 'add-stroke', layerId: 'layer-1', stroke: brush() },
    { op: 'remove-layer', layerId: 'layer-1' },
    { op: 'update-layer', layerId: 'layer-1', patch: { x: 10 } },
    { op: 'reorder-layer', layerId: 'layer-1', beforeId: null },
  ] as ImageEdit[]) { assert.throws(() => applyImageEdits(document, [edit]), /Unlock/); }
  const unlocked = applyImageEdits(document, [
    { op: 'update-layer', layerId: 'layer-1', patch: { locked: false } },
    { op: 'add-stroke', layerId: 'layer-1', stroke: brush() },
  ]);
  assert.equal((unlocked.layers[0] as ImagePaintLayer).strokes.length, 1);
});

test('crop is nondestructive and resize preserves intrinsic paint coordinates', () => {
  const before = applyImageEdits(sample(), [{ op: 'add-stroke', layerId: 'layer-1', stroke: brush() }]);
  const crop = applyImageEdits(before, [{ op: 'crop', x: 32, y: 64, width: 256, height: 256 }]);
  assert.equal(crop.layers[0].x, -32);
  assert.equal(crop.layers[0].y, -64);
  assert.equal(crop.width, 256);
  const resized = applyImageEdits(crop, [{ op: 'resize', width: 128, height: 128 }]);
  assert.equal(resized.layers[0].width, 256);
  assert.equal(resized.layers[0].x, -16);
  assert.equal((resized.layers[0] as ImagePaintLayer).sourceWidth, 512);
  assert.deepEqual((resized.layers[0] as ImagePaintLayer).strokes, (before.layers[0] as ImagePaintLayer).strokes);
  assert.throws(() => applyImageEdits(before, [{ op: 'crop', x: 500, y: 0, width: 100, height: 100 }]), /Crop x/);
});

test('invalid and oversized document inputs are rejected without silently losing layers', () => {
  assert.throws(() => imageSize(8192, 8192), /megapixel/);
  assert.throws(() => imageSize(NaN, 10), /Width/);
  assert.throws(() => validateImageDocument({ ...sample(), layers: [sample().layers[0], sample().layers[0]] }), /unique/);
  assert.throws(() => applyImageEdits(sample(), [{ op: 'update-layer', layerId: 'layer-1', patch: { kind: 'text' } } as unknown as ImageEdit]), /unsupported fields/);
  assert.throws(() => validateImageDocument({ ...sample(), background: 'url(https://example.com)' }), /Colors/);
  assert.throws(() => applyImageEdits(sample(), [{ op: 'update-layer', layerId: 'missing', patch: { visible: false } }]), /no longer/);
});

test('revision conflicts and failed batches preserve saved content', (t) => {
  const { store } = fixture(t);
  let view = store.create({ title: 'Original' });
  const initial = view.document;
  view = store.edit(initial.id, initial.revision, [{ op: 'set-document', title: 'New title' }]);
  assert.throws(() => store.edit(initial.id, initial.revision, [{ op: 'set-document', title: 'Stale' }]), /changed in another/);
  assert.throws(() => store.edit(initial.id, view.document.revision, [
    { op: 'set-document', title: 'Should not save' }, { op: 'remove-layer', layerId: 'missing' },
  ]), /no longer/);
  assert.equal(store.read(initial.id).document.title, 'New title');
  assert.equal(store.read(initial.id).document.revision, 1);
});

test('undo and redo survive reload, advance revisions and branch without stale redo', (t) => {
  const { store, root } = fixture(t);
  let view = store.create({ title: 'Before' });
  const id = view.document.id;
  view = store.edit(id, 0, [{ op: 'set-document', title: 'After' }]);
  assert.equal(view.canUndo, true);
  const reopened = new ImageDocumentStore(root);
  view = reopened.undo(id, 1);
  assert.equal(view.document.title, 'Before');
  assert.equal(view.document.revision, 2);
  assert.equal(view.canRedo, true);
  view = reopened.redo(id, 2);
  assert.equal(view.document.title, 'After');
  view = reopened.undo(id, 3);
  view = reopened.edit(id, 4, [{ op: 'set-document', title: 'Branch' }]);
  assert.equal(view.canRedo, false);
  assert.equal(view.document.revision, 5);
});

test('history is bounded by count and image files are private', (t) => {
  const { store, root } = fixture(t);
  let view = store.create({ title: 'Start' });
  const id = view.document.id;
  for (let index = 0; index < 55; index += 1) {
    view = store.edit(id, view.document.revision, [{ op: 'set-document', title: `Edit ${index}` }]);
  }
  const path = join(root, 'documents', `${id}.json`);
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.undo.length, 50);
  if (process.platform !== 'win32') {
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    assert.equal(lstatSync(join(root, 'documents')).mode & 0o777, 0o700);
  }
});

test('history is bounded by bytes before its entry limit and layer memory is bounded', (t) => {
  const { store, root } = fixture(t);
  let view = store.create({ title: 'Large history' });
  const edits: ImageEdit[] = Array.from({ length: 100 }, (_, index) => ({ op: 'add-layer',
    layer: { ...newImageLayer('text', `text-${index}`, 100, 100), kind: 'text', text: 't'.repeat(16_000),
      fontFamily: 'sans-serif', fontSize: 12, fontWeight: 'normal', color: '#ffffff', align: 'left' } }));
  view = store.edit(view.document.id, view.document.revision, edits);
  for (let index = 0; index < 14; index += 1) {
    view = store.edit(view.document.id, view.document.revision, [{ op: 'set-document', title: `Large ${index}` }]);
  }
  const saved = JSON.parse(readFileSync(join(root, 'documents', `${view.document.id}.json`), 'utf8'));
  assert.ok(saved.undo.length < 14);
  assert.ok(Buffer.byteLength(JSON.stringify(saved.undo)) + Buffer.byteLength(JSON.stringify(saved.redo)) <= 16 * 1024 * 1024);
  assert.throws(() => validateImageDocument({ ...sample(), layers: Array.from({ length: 5 }, (_, index) =>
    newImageLayer('paint', `big-${index}`, 4096, 4096)) }), /combined 64 megapixel/);
});

test('decoder validation runs before any document or embedded asset is persisted', (t) => {
  const { root } = fixture(t);
  const source = new ImageDocumentStore(join(root, 'source'));
  let view = source.create({ title: 'Portable' });
  view = source.importRaster(view.document.id, 0, { name: 'Pixel', dataUrl: PNG });
  const portable = source.exportDocument(view.document.id);
  const target = new ImageDocumentStore(join(root, 'target'), () => { throw new Error('Image pixels could not be decoded.'); });
  const before = target.create({ title: 'Untouched' });
  assert.throws(() => target.importRaster(before.document.id, 0, { name: 'No', dataUrl: PNG }), /pixels/);
  assert.equal(target.read(before.document.id).document.revision, 0);
  assert.throws(() => target.importDocument(portable), /pixels/);
  assert.equal(target.list().length, 1);
});

test('raster import is owned, undoable, portable and integrity checked', (t) => {
  const { store, root } = fixture(t);
  let view = store.create({ title: 'Raster' });
  const id = view.document.id;
  view = store.importRaster(id, 0, { name: 'Tiny', dataUrl: PNG });
  const layer = view.document.layers[1] as ImageRasterLayer;
  assert.equal(layer.sourceWidth, 1);
  assert.equal(store.readAsset(id, layer.assetId), PNG);
  view = store.undo(id, 1);
  assert.equal(view.document.layers.length, 1);
  assert.equal(store.readAsset(id, layer.assetId), PNG, 'undo retains asset for redo');
  view = store.redo(id, 2);
  const portable = store.exportDocument(id);
  const copy = store.importDocument(portable);
  assert.notEqual(copy.document.id, id);
  assert.equal(copy.document.revision, 0);
  assert.equal(copy.canUndo, false);
  assert.equal(store.readAsset(copy.document.id, layer.assetId), PNG);
  const tampered = JSON.parse(portable);
  tampered.document.layers[1].sourceWidth = 2;
  assert.throws(() => store.importDocument(JSON.stringify(tampered)), /dimensions/);
  writeFileSync(join(root, 'assets', id, layer.assetId), Buffer.from('damaged'));
  assert.throws(() => store.readAsset(id, layer.assetId), /changed or is damaged/);
});

test('unused assets are retained only while referenced by document or history', (t) => {
  const { store, root } = fixture(t);
  let view = store.create({ title: 'History' });
  const id = view.document.id;
  view = store.importRaster(id, 0, { name: 'Tiny', dataUrl: PNG });
  const layer = view.document.layers[1] as ImageRasterLayer;
  const asset = join(root, 'assets', id, layer.assetId);
  view = store.undo(id, 1);
  assert.equal(existsSync(asset), true);
  view = store.edit(id, view.document.revision, [{ op: 'set-document', title: 'New branch' }]);
  assert.equal(existsSync(asset), false);
});

test('missing, unreadable and deleted documents never become blank replacements', (t) => {
  const { store, root } = fixture(t);
  assert.throws(() => store.read('missing'), /missing/);
  assert.throws(() => store.edit('missing', 0, [{ op: 'set-document', title: 'No' }]), /missing/);
  const view = store.create({ title: 'Corrupt' });
  const id = view.document.id;
  const path = join(root, 'documents', `${id}.json`);
  writeFileSync(path, '{broken');
  assert.throws(() => store.read(id), /preserved/);
  assert.throws(() => store.edit(id, 0, [{ op: 'set-document', title: 'No' }]), /preserved/);
  assert.equal(readFileSync(path, 'utf8'), '{broken');
  assert.equal(store.list().length, 0);
  const other = store.create({ title: 'Delete' }).document;
  store.remove(other.id);
  assert.throws(() => store.edit(other.id, 0, [{ op: 'set-document', title: 'Recreate' }]), /missing/);
});

test('path traversal, document symlinks and asset directory symlinks are refused', (t) => {
  const { store, root } = fixture(t);
  assert.throws(() => store.read('../outside'), /Invalid/);
  const view = store.create({ title: 'Safe' });
  const id = view.document.id;
  const file = join(root, 'documents', `${id}.json`);
  const outside = join(root, 'outside.json');
  writeFileSync(outside, readFileSync(file));
  rmSync(file);
  symlinkSync(outside, file);
  assert.throws(() => store.read(id), /missing or unreadable/);
  rmSync(file);
  writeFileSync(file, readFileSync(outside));
  const assetDirectory = join(root, 'assets', id);
  rmSync(assetDirectory, { recursive: true });
  symlinkSync(root, assetDirectory);
  assert.throws(() => store.importRaster(id, 0, { name: 'No', dataUrl: PNG }), /owned directory/);
  assert.equal(readdirSync(root).some((name) => name.startsWith('asset-')), false);
});

test('raster validation rejects mismatched media, remote URLs and decompression bombs', () => {
  assert.throws(() => inspectImageDataUrl('https://example.com/image.png'), /PNG or JPEG/);
  assert.throws(() => inspectImageDataUrl('data:image/svg+xml;base64,PHN2Zy8+'), /PNG or JPEG/);
  assert.throws(() => inspectImageDataUrl('data:image/webp;base64,UklGRg=='), /WebP import is not supported/);
  assert.throws(() => inspectImageDataUrl(PNG.replace('image/png', 'image/jpeg')), /JPEG/);
  const bytes = Buffer.from(PNG.split(',')[1], 'base64');
  bytes.writeUInt32BE(8192, 16);
  bytes.writeUInt32BE(8192, 20);
  assert.throws(() => inspectImageDataUrl(`data:image/png;base64,${bytes.toString('base64')}`), /safe preview limit|megapixel/);
  assert.throws(() => inspectImageDataUrl(PNG.slice(0, -1)), /base64/);
});

test('portable imports reject foreign assets and archive corruption atomically', (t) => {
  const { store, root } = fixture(t);
  const initial = store.create({ title: 'Initial' });
  const archive = JSON.parse(store.exportDocument(initial.document.id));
  archive.assets['../outside.png'] = PNG;
  assert.throws(() => store.importDocument(JSON.stringify(archive)), /exactly the assets/);
  assert.equal(store.list().length, 1);
  const encoded = Buffer.from(PNG.split(',')[1], 'base64');
  const wrongId = `asset-${createHash('sha256').update('wrong').digest('hex')}.png`;
  archive.assets = { [wrongId]: PNG };
  archive.document.layers.push({ ...newImageLayer('paint', 'raster', 1, 1), kind: 'raster', assetId: wrongId,
    sourceWidth: 1, sourceHeight: 1 });
  assert.throws(() => store.importDocument(JSON.stringify(archive)), /integrity/);
  assert.equal(readdirSync(join(root, 'documents')).length, 1);
  assert.ok(encoded.length > 0);
});

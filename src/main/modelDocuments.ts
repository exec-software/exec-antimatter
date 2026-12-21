import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  MODEL_DOCUMENT_BYTES, MODEL_MESH_BYTES, MODEL_TEXTURE_BYTES,
  applyModelEdits, emptyModelDocument, isModelAssetId, modelAssetId, modelId, summarizeModelDocument, validateModelDocument,
  type MeshFormat, type MeshStats, type ModelCreateOptions, type ModelDocument, type ModelDocumentSummary,
  type ModelDocumentView, type ModelEdit, type ModelSource, type ModelTexture, type TextureSlot,
} from '../api/modelStudio';
import { ensurePrivateDirectory, writePrivateFileAtomic } from './privateState';

/**
 * Where a 3D document lives, and the one writer that may change it.
 *
 * The same shape as the image and audio stores, for the same reason: one synchronous writer in
 * main is what stops a tool call in the middle of a turn and a drag in the viewport from
 * overwriting each other. The differences are all about size — a mesh asset is two orders of
 * magnitude bigger than a raster layer, so history holds documents and never assets, and assets
 * are content-addressed so regenerating the same geometry twice costs one copy.
 */

const HISTORY_LIMIT = 50;
const HISTORY_BYTES = 8 * 1024 * 1024;
const STORE_BYTES = MODEL_DOCUMENT_BYTES + HISTORY_BYTES + 4096;
const PORTABLE_BYTES = 16 * 1024 * 1024;

const MESH_EXTENSIONS: Readonly<Record<MeshFormat, string>> = Object.freeze({
  glb: 'glb', gltf: 'gltf', obj: 'obj', stl: 'stl', ply: 'ply',
});

interface StoredModel {
  version: 1;
  document: ModelDocument;
  undo: ModelDocument[];
  redo: ModelDocument[];
}

export interface MeshImport {
  name: string;
  format: MeshFormat;
  bytes: Uint8Array;
  /** Measured by whoever parsed the geometry — the viewport on import, the sidecar on generation. */
  stats: MeshStats;
  source?: ModelSource | null;
  materialId?: string | null;
}

export interface TextureImport {
  name: string;
  slot: TextureSlot;
  /** PNG or JPEG bytes. */
  bytes: Uint8Array;
  width: number;
  height: number;
  source?: ModelSource | null;
}

const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid model document data.');
  return value as Record<string, unknown>;
}

function readOwnedFile(path: string, limit: number): Buffer {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry?.isFile() || entry.isSymbolicLink()) throw new Error('This model document or asset is missing or unreadable.');
  let descriptor: number;
  try { descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)); }
  catch { throw new Error('This model document or asset is missing or unreadable.'); }
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.size < 1 || stats.size > limit) {
      throw new Error('This model document or asset is too large or unreadable.');
    }
    const buffer = Buffer.alloc(stats.size + 1);
    let count = 0;
    while (count < buffer.length) {
      const received = readSync(descriptor, buffer, count, buffer.length - count, null);
      if (received === 0) break;
      count += received;
    }
    if (count !== stats.size) throw new Error('The model file changed while it was being read.');
    return buffer.subarray(0, count);
  } finally { closeSync(descriptor); }
}

/**
 * A GLB's own header, checked before the bytes are stored.
 *
 * Not a parse — the viewport does that — but enough that a document cannot end up referring to a
 * mesh asset which is actually a text file or a truncated download. A truncated GLB is the
 * specific failure a cancelled generation leaves behind, and it is worth catching here rather
 * than as a loader exception three screens away.
 */
export function inspectMeshBytes(bytes: Uint8Array, format: MeshFormat): void {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) throw new Error('The mesh file is empty or too small to be valid.');
  if (bytes.length > MODEL_MESH_BYTES) throw new Error('The mesh exceeds the 192 MiB import limit.');
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (format === 'glb') {
    if (buffer.toString('ascii', 0, 4) !== 'glTF') throw new Error('That file is not a binary glTF (.glb).');
    if (buffer.readUInt32LE(4) !== 2) throw new Error('Only glTF 2.0 binary files are supported.');
    const declared = buffer.readUInt32LE(8);
    if (declared !== buffer.length) {
      throw new Error('This .glb is truncated or padded: its header length does not match the file. A cancelled generation can leave one behind.');
    }
  }
  if (format === 'gltf' || format === 'obj' || format === 'ply') {
    // Text formats: refuse a NUL, which means binary content under a text extension.
    if (buffer.subarray(0, 4096).includes(0) && format !== 'ply') {
      throw new Error(`That file is not text, so it is not a valid .${format}.`);
    }
  }
}

function inspectImageBytes(bytes: Uint8Array): 'png' | 'jpg' {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) throw new Error('The texture file is empty or too small to be valid.');
  if (bytes.length > MODEL_TEXTURE_BYTES) throw new Error('The texture exceeds the 64 MiB import limit.');
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  throw new Error('A texture must be a PNG or JPEG.');
}

export class ModelDocumentStore {
  constructor(private readonly root: string | (() => string)) {}

  private directory(...parts: string[]): string {
    let path = typeof this.root === 'function' ? this.root() : this.root;
    ensurePrivateDirectory(path);
    for (const part of parts) { path = join(path, part); ensurePrivateDirectory(path); }
    return path;
  }
  private file(id: string): string { return join(this.directory('documents'), `${modelId(id)}.json`); }
  private assetPath(id: string, assetId: string): string {
    return join(this.directory('assets', modelId(id)), modelAssetId(assetId));
  }
  /** The directory the media scheme serves a document's assets from. */
  assetsDir(id: string): string { return this.directory('assets', modelId(id)); }

  private load(id: string): StoredModel {
    const bytes = readOwnedFile(this.file(id), STORE_BYTES);
    let source: Record<string, unknown>;
    try { source = object(JSON.parse(bytes.toString('utf8'))); }
    catch { throw new Error('This model document could not be read. Its saved contents have been preserved.'); }
    if (source.version !== 1 || !Array.isArray(source.undo) || !Array.isArray(source.redo)
      || source.undo.length > HISTORY_LIMIT || source.redo.length > HISTORY_LIMIT) {
      throw new Error('This model document uses an unsupported storage format.');
    }
    const document = validateModelDocument(source.document);
    const undo = source.undo.map(validateModelDocument);
    const redo = source.redo.map(validateModelDocument);
    if ([document, ...undo, ...redo].some((entry) => entry.id !== id)) throw new Error('The model document identity is inconsistent.');
    if (jsonBytes(document) > MODEL_DOCUMENT_BYTES || jsonBytes(undo) + jsonBytes(redo) > HISTORY_BYTES) {
      throw new Error('This model document exceeds its storage limit.');
    }
    return { version: 1, document, undo, redo };
  }
  private view(state: StoredModel): ModelDocumentView {
    return { document: state.document, canUndo: state.undo.length > 0, canRedo: state.redo.length > 0 };
  }
  private checkRevision(state: StoredModel, revision: number): void {
    if (!Number.isSafeInteger(revision) || state.document.revision !== revision) {
      throw new Error('This model changed in another editor or agent turn. Read it again before applying this edit.');
    }
  }
  private save(state: StoredModel): ModelDocumentView {
    if (jsonBytes(state.document) > MODEL_DOCUMENT_BYTES) throw new Error('This model has reached its document size limit.');
    state.undo = state.undo.slice(-HISTORY_LIMIT);
    state.redo = state.redo.slice(-HISTORY_LIMIT);
    while (jsonBytes(state.undo) + jsonBytes(state.redo) > HISTORY_BYTES) {
      if (state.undo.length) state.undo.shift(); else state.redo.shift();
    }
    writePrivateFileAtomic(this.file(state.document.id), JSON.stringify(state));
    this.discardUnreferencedAssets(state);
    return this.view(state);
  }
  /**
   * Drop assets nothing in the document or its history refers to.
   *
   * Worth more here than in the image store: a rejected geometry bake is nine gigabytes of
   * weights' worth of output, and three of them is most of a disk.
   */
  private discardUnreferencedAssets(state: StoredModel): void {
    const retained = new Set([state.document, ...state.undo, ...state.redo].flatMap((document) => [
      ...document.meshes.map((mesh) => mesh.assetId),
      ...document.textures.map((texture) => texture.assetId),
      ...document.meshes.map((mesh) => mesh.source?.conceptAssetId),
      ...document.textures.map((texture) => texture.source?.conceptAssetId),
    ].filter((entry): entry is string => Boolean(entry))));
    try {
      const directory = this.directory('assets', state.document.id);
      for (const name of readdirSync(directory)) {
        if (isModelAssetId(name) && !retained.has(name)) rmSync(join(directory, name), { force: true });
      }
    } catch (error) {
      // The save succeeded. A cleanup failure must not make the caller replay a stored edit.
      console.warn('[model] unused asset cleanup failed:', error);
    }
  }
  private validateAssets(document: ModelDocument): void {
    const expect = (assetId: string, limit: number, what: string) => {
      const stats = lstatSync(this.assetPath(document.id, assetId), { throwIfNoEntry: false });
      if (!stats?.isFile() || stats.isSymbolicLink() || stats.size < 1 || stats.size > limit) {
        throw new Error(`A ${what} refers to a missing or invalid owned asset.`);
      }
    };
    for (const mesh of document.meshes) expect(mesh.assetId, MODEL_MESH_BYTES, 'mesh');
    for (const texture of document.textures) expect(texture.assetId, MODEL_TEXTURE_BYTES, 'texture');
  }

  list(): ModelDocumentSummary[] {
    const files = readdirSync(this.directory('documents')).filter((name) => name.endsWith('.json')).slice(0, 1000);
    const documents: ModelDocumentSummary[] = [];
    for (const file of files) {
      try { documents.push(summarizeModelDocument(this.load(file.slice(0, -5)).document)); }
      catch { /* Keep unreadable files for recovery without breaking the other documents. */ }
    }
    return documents.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  create(options: ModelCreateOptions = {}): ModelDocumentView {
    const document = emptyModelDocument(`model-${randomUUID()}`, options);
    return this.save({ version: 1, document, undo: [], redo: [] });
  }

  read(id: string): ModelDocumentView { return this.view(this.load(modelId(id))); }

  edit(id: string, revision: number, edits: readonly ModelEdit[]): ModelDocumentView {
    const state = this.load(modelId(id));
    this.checkRevision(state, revision);
    const document = applyModelEdits(state.document, edits);
    this.validateAssets(document);
    return this.save({ version: 1, document, undo: [...state.undo, state.document], redo: [] });
  }

  private travel(id: string, revision: number, direction: 'undo' | 'redo'): ModelDocumentView {
    const state = this.load(modelId(id));
    this.checkRevision(state, revision);
    const snapshot = state[direction].pop();
    if (!snapshot) return this.view(state);
    const destination = direction === 'undo' ? state.redo : state.undo;
    destination.push(state.document);
    state.document = { ...snapshot, revision: revision + 1, updatedAt: new Date().toISOString() };
    this.validateAssets(state.document);
    return this.save(state);
  }
  undo(id: string, revision: number): ModelDocumentView { return this.travel(id, revision, 'undo'); }
  redo(id: string, revision: number): ModelDocumentView { return this.travel(id, revision, 'redo'); }

  remove(id: string): ModelDocumentSummary[] {
    this.load(modelId(id));
    // Unlink the validated document first, so a late edit cannot recreate it.
    rmSync(this.file(id));
    const assetDirectory = join(this.directory('assets'), id);
    const stats = lstatSync(assetDirectory, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink()) rmSync(assetDirectory);
    else if (stats?.isDirectory()) rmSync(assetDirectory, { recursive: true });
    return this.list();
  }

  /** Store bytes under their own hash and return the asset id, without touching the document. */
  private storeAsset(id: string, bytes: Uint8Array, extension: string): { assetId: string; existed: boolean; path: string } {
    const assetId = `asset-${createHash('sha256').update(bytes).digest('hex')}.${extension}`;
    const path = this.assetPath(id, assetId);
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error('This model asset path is not an owned file.');
    if (!existing) writePrivateFileAtomic(path, bytes);
    return { assetId, existed: Boolean(existing), path };
  }

  /**
   * Attach geometry as a new mesh.
   *
   * The asset is written before the document, and removed again if the document write fails, so
   * the two never disagree. A hash collision with an identical existing asset is the normal case
   * for a regenerated mesh and is reused rather than rewritten.
   */
  importMesh(id: string, revision: number, mesh: MeshImport): ModelDocumentView {
    const state = this.load(modelId(id));
    this.checkRevision(state, revision);
    if (!mesh || typeof mesh.name !== 'string' || mesh.name.length > 160) {
      throw new Error('The imported mesh needs a name of at most 160 characters.');
    }
    inspectMeshBytes(mesh.bytes, mesh.format);
    const stored = this.storeAsset(id, mesh.bytes, MESH_EXTENSIONS[mesh.format]);
    try {
      const document = applyModelEdits(state.document, [{
        op: 'add-mesh',
        mesh: {
          id: `mesh-${randomUUID()}`,
          name: mesh.name.trim() || 'Imported mesh',
          format: mesh.format,
          assetId: stored.assetId,
          visible: true,
          locked: false,
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          materialId: mesh.materialId ?? state.document.materials[0]?.id ?? null,
          stats: mesh.stats,
          source: mesh.source ?? null,
        },
      }]);
      this.validateAssets(document);
      return this.save({ version: 1, document, undo: [...state.undo, state.document], redo: [] });
    } catch (error) {
      if (!stored.existed) rmSync(stored.path, { force: true });
      throw error;
    }
  }

  /** Attach an image as a texture. Binding it to a material is a separate, explicit edit. */
  importTexture(id: string, revision: number, texture: TextureImport): ModelDocumentView {
    const state = this.load(modelId(id));
    this.checkRevision(state, revision);
    if (!texture || typeof texture.name !== 'string' || texture.name.length > 160) {
      throw new Error('The imported texture needs a name of at most 160 characters.');
    }
    const extension = inspectImageBytes(texture.bytes);
    const stored = this.storeAsset(id, texture.bytes, extension);
    try {
      const entry: ModelTexture = {
        id: `texture-${randomUUID()}`,
        name: texture.name.trim() || 'Imported texture',
        assetId: stored.assetId,
        slot: texture.slot,
        width: texture.width,
        height: texture.height,
        colorSpace: texture.slot === 'baseColor' || texture.slot === 'emissive' ? 'srgb' : 'linear',
        source: texture.source ?? null,
      };
      const document = applyModelEdits(state.document, [{ op: 'add-texture', texture: entry }]);
      this.validateAssets(document);
      return this.save({ version: 1, document, undo: [...state.undo, state.document], redo: [] });
    } catch (error) {
      if (!stored.existed) rmSync(stored.path, { force: true });
      throw error;
    }
  }

  /**
   * Store concept art without putting it in the scene.
   *
   * The reference image a mesh was generated from belongs to the document — it is what the next
   * regeneration conditions on, and what a reviewer wants beside the result — but it is not
   * geometry and not a texture, so it is held only as an asset that a `source` points at.
   */
  attachConcept(id: string, bytes: Uint8Array): string {
    this.load(modelId(id));
    return this.storeAsset(id, bytes, inspectImageBytes(bytes)).assetId;
  }

  /** The bytes of one asset, checked against the hash in its own name. */
  readAsset(id: string, assetId: string): { bytes: Buffer; extension: string } {
    const state = this.load(modelId(id));
    modelAssetId(assetId);
    const known = [state.document, ...state.undo, ...state.redo].some((document) =>
      document.meshes.some((mesh) => mesh.assetId === assetId || mesh.source?.conceptAssetId === assetId)
      || document.textures.some((texture) => texture.assetId === assetId || texture.source?.conceptAssetId === assetId));
    if (!known) throw new Error('That asset does not belong to this model document.');
    const extension = assetId.split('.').pop() ?? '';
    const limit = ['png', 'jpg'].includes(extension) ? MODEL_TEXTURE_BYTES : MODEL_MESH_BYTES;
    const bytes = readOwnedFile(this.assetPath(id, assetId), limit);
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (!assetId.startsWith(`asset-${hash}.`)) throw new Error('This model asset has changed or is damaged.');
    return { bytes, extension };
  }

  /**
   * The document as portable JSON, without its assets.
   *
   * Deliberately not a bundle. A model project with its geometry and 4K maps inlined as base64 is
   * hundreds of megabytes of JSON that no editor will open and no diff will survive — and the
   * assets are content-addressed, so a bundle format is a thing to design properly rather than
   * to approximate here. This exports the decisions; `export-mesh` exports the geometry.
   */
  exportDocument(id: string): string {
    const state = this.load(modelId(id));
    const payload = JSON.stringify({ format: 'antimatter-model', version: 1, document: state.document }, null, 2);
    if (Buffer.byteLength(payload, 'utf8') > PORTABLE_BYTES) throw new Error('This model project is too large to export.');
    return payload;
  }

  importDocument(json: string): ModelDocumentView {
    if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > PORTABLE_BYTES) {
      throw new Error('That is not an Antimatter model project file.');
    }
    let parsed: Record<string, unknown>;
    try { parsed = object(JSON.parse(json)); }
    catch { throw new Error('That model project file could not be read.'); }
    if (parsed.format !== 'antimatter-model' || parsed.version !== 1) {
      throw new Error('That file is not an Antimatter model project this release can open.');
    }
    const incoming = validateModelDocument(parsed.document);
    // A fresh id, always: importing must not overwrite a document that happens to share an id,
    // and the assets it refers to are not here anyway.
    const document: ModelDocument = {
      ...incoming,
      id: `model-${randomUUID()}`,
      // Its meshes and textures point at assets this machine does not have, so they are dropped
      // rather than imported broken. The materials, shaders, notes and view are the portable part.
      meshes: [],
      textures: [],
      materials: incoming.materials.map((material) => ({ ...material, maps: {} })),
      revision: 0,
      updatedAt: new Date().toISOString(),
    };
    return this.save({ version: 1, document: validateModelDocument(document), undo: [], redo: [] });
  }
}

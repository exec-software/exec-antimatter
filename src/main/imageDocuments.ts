import { createHash, randomUUID } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  IMAGE_ASSET_BYTES, IMAGE_DOCUMENT_BYTES, applyImageEdits, emptyImageDocument, imageAssetId, imageId,
  imageSize, summarizeImageDocument, validateImageDocument,
  type ImageCreateOptions, type ImageDocument, type ImageDocumentSummary, type ImageDocumentView,
  type ImageEdit, type ImageRasterImport, type ImageRasterLayer,
} from '../api/imageEditor';
import { boundedEncodedImageDimensions } from './preview/imageDimensions';
import { ensurePrivateDirectory, writePrivateFileAtomic } from './privateState';
import { location as universesRoot } from './universes';

const HISTORY_LIMIT = 50;
const HISTORY_BYTES = 16 * 1024 * 1024;
const STORE_BYTES = IMAGE_DOCUMENT_BYTES + HISTORY_BYTES + 4096;
const PORTABLE_BYTES = 96 * 1024 * 1024;

interface StoredImage {
  version: 1;
  document: ImageDocument;
  undo: ImageDocument[];
  redo: ImageDocument[];
}
interface EncodedImage {
  bytes: Buffer;
  mediaType: 'image/png' | 'image/jpeg';
  extension: 'png' | 'jpg';
  width: number;
  height: number;
}
export type ImageRasterValidator = (bytes: Buffer, mediaType: EncodedImage['mediaType'],
  dimensions: { width: number; height: number }) => void;

function jsonBytes(value: unknown): number { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error('Invalid image document data.'); }
  return value as Record<string, unknown>;
}

/** Data URLs carry bytes, never paths or remote URLs that could expose unrelated files. */
export function inspectImageDataUrl(dataUrl: unknown): EncodedImage {
  if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(IMAGE_ASSET_BYTES / 3) * 4 + 64) {
    throw new Error('The image exceeds the 16 MiB import limit.');
  }
  if (dataUrl.startsWith('data:image/webp;')) {
    throw new Error('WebP import is not supported in this build. Convert it to PNG or JPEG first.');
  }
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]*={0,2})$/.exec(dataUrl);
  if (!match || match[2].length % 4 !== 0 || !match[2]) { throw new Error('Import a PNG or JPEG image as a base64 data URL.'); }
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > IMAGE_ASSET_BYTES || bytes.toString('base64') !== match[2]) {
    throw new Error('The image encoding is invalid or too large.');
  }
  const mediaType = match[1] as EncodedImage['mediaType'];
  if (mediaType === 'image/png' && !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error('The image is not a PNG.');
  }
  if (mediaType === 'image/png') {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      if (bytes.toString('ascii', offset + 4, offset + 8) === 'acTL') {
        throw new Error('Import a still image; animated PNG is not supported.');
      }
      if (offset + 12 + length > bytes.length) { break; }
      offset += 12 + length;
    }
  }
  const dimensions = boundedEncodedImageDimensions(bytes, mediaType);
  imageSize(dimensions.width, dimensions.height);
  return { bytes, mediaType, extension: mediaType === 'image/png' ? 'png' : 'jpg',
    ...dimensions };
}

function readOwnedFile(path: string, limit: number): Buffer {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry?.isFile() || entry.isSymbolicLink()) { throw new Error('This image document or asset is missing or unreadable.'); }
  let descriptor: number;
  try { descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)); }
  catch { throw new Error('This image document or asset is missing or unreadable.'); }
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.size < 1 || stats.size > limit) { throw new Error('This image document or asset is too large or unreadable.'); }
    const buffer = Buffer.alloc(stats.size + 1);
    let count = 0;
    while (count < buffer.length) {
      const received = readSync(descriptor, buffer, count, buffer.length - count, null);
      if (received === 0) { break; }
      count += received;
    }
    if (count !== stats.size) { throw new Error('The image file changed while it was being read.'); }
    return buffer.subarray(0, count);
  } finally { closeSync(descriptor); }
}

/** One synchronous writer in main prevents agent and canvas edits from overwriting each other. */
export class ImageDocumentStore {
  constructor(private readonly root: string | (() => string), private readonly validateRaster?: ImageRasterValidator) {}

  private directory(...parts: string[]): string {
    let path = typeof this.root === 'function' ? this.root() : this.root;
    ensurePrivateDirectory(path);
    for (const part of parts) { path = join(path, part); ensurePrivateDirectory(path); }
    return path;
  }
  private file(id: string): string { return join(this.directory('documents'), `${imageId(id)}.json`); }
  private assetPath(id: string, assetId: string): string {
    return join(this.directory('assets', imageId(id)), imageAssetId(assetId));
  }
  private load(id: string): StoredImage {
    const bytes = readOwnedFile(this.file(id), STORE_BYTES);
    let source: Record<string, unknown>;
    try { source = object(JSON.parse(bytes.toString('utf8'))); }
    catch { throw new Error('This image document could not be read. Its saved contents have been preserved.'); }
    if (source.version !== 1 || !Array.isArray(source.undo) || !Array.isArray(source.redo)
      || source.undo.length > HISTORY_LIMIT || source.redo.length > HISTORY_LIMIT) {
      throw new Error('This image document uses an unsupported storage format.');
    }
    const document = validateImageDocument(source.document);
    const undo = source.undo.map(validateImageDocument);
    const redo = source.redo.map(validateImageDocument);
    if ([document, ...undo, ...redo].some((entry) => entry.id !== id)) { throw new Error('The image document identity is inconsistent.'); }
    if (jsonBytes(document) > IMAGE_DOCUMENT_BYTES || jsonBytes(undo) + jsonBytes(redo) > HISTORY_BYTES) {
      throw new Error('This image document exceeds its storage limit.');
    }
    return { version: 1, document, undo, redo };
  }
  private view(state: StoredImage): ImageDocumentView {
    return { document: state.document, canUndo: state.undo.length > 0, canRedo: state.redo.length > 0 };
  }
  private checkRevision(state: StoredImage, revision: number): void {
    if (!Number.isSafeInteger(revision) || state.document.revision !== revision) {
      throw new Error('This image changed in another editor or agent turn. Reload it before applying this edit.');
    }
  }
  private save(state: StoredImage): ImageDocumentView {
    if (jsonBytes(state.document) > IMAGE_DOCUMENT_BYTES) { throw new Error('This image has reached its document size limit.'); }
    state.undo = state.undo.slice(-HISTORY_LIMIT);
    state.redo = state.redo.slice(-HISTORY_LIMIT);
    while (jsonBytes(state.undo) + jsonBytes(state.redo) > HISTORY_BYTES) {
      if (state.undo.length) { state.undo.shift(); } else { state.redo.shift(); }
    }
    writePrivateFileAtomic(this.file(state.document.id), JSON.stringify(state));
    this.discardUnreferencedAssets(state);
    return this.view(state);
  }
  private discardUnreferencedAssets(state: StoredImage): void {
    const retained = new Set([state.document, ...state.undo, ...state.redo].flatMap((document) => document.layers
      .filter((layer): layer is ImageRasterLayer => layer.kind === 'raster').map((layer) => layer.assetId)));
    try {
      const directory = this.directory('assets', state.document.id);
      for (const name of readdirSync(directory)) {
        if (/^asset-[a-f0-9]{64}\.(png|jpg)$/.test(name) && !retained.has(name)) {
          rmSync(join(directory, name), { force: true });
        }
      }
    } catch (error) {
      // Saving succeeded. A cleanup failure must not make the caller replay an already-saved edit.
      console.warn('[image] unused asset cleanup failed:', error);
    }
  }
  private validateAssets(document: ImageDocument): void {
    for (const layer of document.layers) {
      if (layer.kind !== 'raster') { continue; }
      const path = this.assetPath(document.id, layer.assetId);
      const stats = lstatSync(path, { throwIfNoEntry: false });
      if (!stats?.isFile() || stats.isSymbolicLink() || stats.size < 1 || stats.size > IMAGE_ASSET_BYTES) {
        throw new Error('A raster layer refers to a missing or invalid owned image asset.');
      }
    }
  }

  list(): ImageDocumentSummary[] {
    const files = readdirSync(this.directory('documents')).filter((name) => name.endsWith('.json')).slice(0, 1000);
    const documents: ImageDocumentSummary[] = [];
    for (const file of files) {
      try { documents.push(summarizeImageDocument(this.load(file.slice(0, -5)).document)); }
      catch { /* Preserve unreadable files for recovery, without breaking other documents. */ }
    }
    return documents.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }
  create(options: ImageCreateOptions = {}): ImageDocumentView {
    const document = emptyImageDocument(`image-${randomUUID()}`, options);
    return this.save({ version: 1, document, undo: [], redo: [] });
  }
  read(id: string): ImageDocumentView { return this.view(this.load(imageId(id))); }
  edit(id: string, revision: number, edits: readonly ImageEdit[]): ImageDocumentView {
    const state = this.load(imageId(id));
    this.checkRevision(state, revision);
    const document = applyImageEdits(state.document, edits);
    this.validateAssets(document);
    return this.save({ version: 1, document, undo: [...state.undo, state.document], redo: [] });
  }
  private travel(id: string, revision: number, direction: 'undo' | 'redo'): ImageDocumentView {
    const state = this.load(imageId(id));
    this.checkRevision(state, revision);
    const snapshot = state[direction].pop();
    if (!snapshot) { return this.view(state); }
    const destination = direction === 'undo' ? state.redo : state.undo;
    destination.push(state.document);
    state.document = { ...snapshot, revision: revision + 1, updatedAt: new Date().toISOString() };
    this.validateAssets(state.document);
    return this.save(state);
  }
  undo(id: string, revision: number): ImageDocumentView { return this.travel(id, revision, 'undo'); }
  redo(id: string, revision: number): ImageDocumentView { return this.travel(id, revision, 'redo'); }
  remove(id: string): ImageDocumentSummary[] {
    this.load(imageId(id));
    // Unlinking the validated document first prevents recreating it through late edits.
    rmSync(this.file(id));
    const assets = this.directory('assets');
    const assetDirectory = join(assets, id);
    const stats = lstatSync(assetDirectory, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink()) { rmSync(assetDirectory); }
    else if (stats?.isDirectory()) { rmSync(assetDirectory, { recursive: true }); }
    return this.list();
  }
  importRaster(id: string, revision: number, image: ImageRasterImport): ImageDocumentView {
    const state = this.load(imageId(id));
    this.checkRevision(state, revision);
    if (!image || typeof image.name !== 'string' || image.name.length > 160) { throw new Error('The imported image needs a name of at most 160 characters.'); }
    const encoded = inspectImageDataUrl(image.dataUrl);
    this.validateRaster?.(encoded.bytes, encoded.mediaType, encoded);
    const assetId = `asset-${createHash('sha256').update(encoded.bytes).digest('hex')}.${encoded.extension}`;
    const path = this.assetPath(id, assetId);
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing && (!existing.isFile() || existing.isSymbolicLink())) { throw new Error('This image asset path is not an owned file.'); }
    const scale = Math.min(1, state.document.width / encoded.width, state.document.height / encoded.height);
    const layer: ImageRasterLayer = { id: `layer-${randomUUID()}`, name: image.name.trim() || 'Imported image', kind: 'raster',
      visible: true, locked: false, opacity: 1, blendMode: 'normal', x: 0, y: 0, rotation: 0,
      width: encoded.width * scale, height: encoded.height * scale, sourceWidth: encoded.width,
      sourceHeight: encoded.height, assetId };
    const document = applyImageEdits(state.document, [{ op: 'add-layer', layer }]);
    if (jsonBytes(document) > IMAGE_DOCUMENT_BYTES) { throw new Error('This image has reached its document size limit.'); }
    if (!existing) { writePrivateFileAtomic(path, encoded.bytes); }
    try { return this.save({ version: 1, document, undo: [...state.undo, state.document], redo: [] }); }
    catch (error) { if (!existing) { rmSync(path, { force: true }); } throw error; }
  }
  readAsset(id: string, assetId: string): string {
    const state = this.load(imageId(id));
    imageAssetId(assetId);
    const known = [state.document, ...state.undo, ...state.redo].some((document) => document.layers.some((layer) =>
      layer.kind === 'raster' && layer.assetId === assetId));
    if (!known) { throw new Error('That asset does not belong to this image document.'); }
    const bytes = readOwnedFile(this.assetPath(id, assetId), IMAGE_ASSET_BYTES);
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (!assetId.startsWith(`asset-${hash}.`)) { throw new Error('This image asset has changed or is damaged.'); }
    const extension = assetId.split('.').pop();
    const mediaType = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
    const dataUrl = `data:${mediaType};base64,${bytes.toString('base64')}`;
    inspectImageDataUrl(dataUrl);
    return dataUrl;
  }
  exportDocument(id: string): string {
    const document = this.load(imageId(id)).document;
    const assets: Record<string, string> = {};
    let size = jsonBytes(document);
    for (const layer of document.layers) {
      if (layer.kind !== 'raster' || assets[layer.assetId]) { continue; }
      const dataUrl = this.readAsset(id, layer.assetId);
      size += Buffer.byteLength(dataUrl);
      if (size > PORTABLE_BYTES - 4096) { throw new Error('This document exceeds the 96 MiB portable export limit.'); }
      assets[layer.assetId] = dataUrl;
    }
    return JSON.stringify({ format: 'antimatter-image', version: 1, document, assets });
  }
  importDocument(json: string): ImageDocumentView {
    if (typeof json !== 'string' || Buffer.byteLength(json) > PORTABLE_BYTES) { throw new Error('The image document exceeds the 96 MiB import limit.'); }
    let source: Record<string, unknown>;
    try { source = object(JSON.parse(json)); } catch { throw new Error('This file is not a readable Image document.'); }
    if (source.format !== 'antimatter-image' || source.version !== 1) { throw new Error('This file is not a supported Antimatter Image document.'); }
    const imported = validateImageDocument(source.document);
    const data = object(source.assets);
    const references = new Set(imported.layers.filter((layer): layer is ImageRasterLayer => layer.kind === 'raster').map((layer) => layer.assetId));
    if (Object.keys(data).length !== references.size || Object.keys(data).some((key) => !references.has(key))) {
      throw new Error('The portable image must contain exactly the assets used by its layers.');
    }
    const encodedAssets = new Map<string, EncodedImage>();
    for (const assetId of references) {
      const encoded = inspectImageDataUrl(data[assetId]);
      this.validateRaster?.(encoded.bytes, encoded.mediaType, encoded);
      const expected = `asset-${createHash('sha256').update(encoded.bytes).digest('hex')}.${encoded.extension}`;
      if (assetId !== expected) { throw new Error('A portable image asset failed its integrity check.'); }
      for (const layer of imported.layers) {
        if (layer.kind === 'raster' && layer.assetId === assetId
          && (layer.sourceWidth !== encoded.width || layer.sourceHeight !== encoded.height)) {
          throw new Error('An image layer’s dimensions do not match its embedded asset.');
        }
      }
      encodedAssets.set(assetId, encoded);
    }
    const now = new Date().toISOString();
    const document = { ...imported, id: `image-${randomUUID()}`, revision: 0, createdAt: now, updatedAt: now };
    if (jsonBytes(document) > IMAGE_DOCUMENT_BYTES) { throw new Error('This image exceeds its document size limit.'); }
    try {
      for (const [assetId, encoded] of encodedAssets) { writePrivateFileAtomic(this.assetPath(document.id, assetId), encoded.bytes); }
      return this.save({ version: 1, document, undo: [], redo: [] });
    } catch (error) {
      rmSync(join(this.directory('assets'), document.id), { recursive: true, force: true });
      throw error;
    }
  }
}

let customRoot: string | null = null;
let rasterValidator: ImageRasterValidator | undefined;
const store = new ImageDocumentStore(() => customRoot ?? join(universesRoot(), 'image'),
  (bytes, mediaType, dimensions) => rasterValidator?.(bytes, mediaType, dimensions));
export function useRoot(path: string): void { customRoot = path; }
export function configureRasterValidator(validator: ImageRasterValidator): void { rasterValidator = validator; }
export const list = (): ImageDocumentSummary[] => store.list();
export const create = (options: ImageCreateOptions = {}): ImageDocumentView => store.create(options);
export const read = (id: string): ImageDocumentView => store.read(id);
export const edit = (id: string, revision: number, edits: readonly ImageEdit[]): ImageDocumentView => store.edit(id, revision, edits);
export const undo = (id: string, revision: number): ImageDocumentView => store.undo(id, revision);
export const redo = (id: string, revision: number): ImageDocumentView => store.redo(id, revision);
export const remove = (id: string): ImageDocumentSummary[] => store.remove(id);
export const importRaster = (id: string, revision: number, image: ImageRasterImport): ImageDocumentView => store.importRaster(id, revision, image);
export const readAsset = (id: string, assetId: string): string => store.readAsset(id, assetId);
export const importDocument = (json: string): ImageDocumentView => store.importDocument(json);
export const exportDocument = (id: string): string => store.exportDocument(id);

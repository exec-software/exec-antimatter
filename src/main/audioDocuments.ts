import { createHash, randomUUID } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  AUDIO_ASSET_BYTES, AUDIO_DOCUMENT_BYTES, AUDIO_PORTABLE_BYTES, AUDIO_TIMELINE_SECONDS,
  applyAudioEdits, audioAssetId, audioId, emptyAudioDocument, newAudioTrack, summarizeAudioDocument, validateAudioDocument,
  type AudioAsset, type AudioCreateOptions, type AudioDocument, type AudioDocumentSummary, type AudioDocumentView,
  type AudioEdit, type AudioImport,
} from '../api/audioEditor';
import { ensurePrivateDirectory, writePrivateFileAtomic } from './privateState';
import { location as universesRoot } from './universes';

const HISTORY_LIMIT = 50;
const HISTORY_BYTES = 16 * 1024 * 1024;
const STORE_BYTES = AUDIO_DOCUMENT_BYTES + HISTORY_BYTES + 4096;
interface StoredAudio { version: 1; document: AudioDocument; undo: AudioDocument[]; redo: AudioDocument[] }
export interface AudioWaveInfo {
  sampleRate: number; channels: 1 | 2; frames: number; duration: number; bytes: number;
  format: 'pcm' | 'float'; bitsPerSample: 16 | 24 | 32; dataOffset: number; dataBytes: number;
}
interface EncodedAudio extends AudioWaveInfo { buffer: Buffer; mediaType: 'audio/wav' }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error('Invalid Audio session data.'); }
  return value as Record<string, unknown>;
}
function jsonBytes(value: unknown): number { return Buffer.byteLength(JSON.stringify(value)); }

/** Full RIFF bounds and sample validation happen before decoded audio is allocated or stored. */
export function inspectWav(value: Uint8Array): AudioWaveInfo {
  if (!(value instanceof Uint8Array) || value.byteLength < 44 || value.byteLength > AUDIO_ASSET_BYTES) {
    throw new Error('Import a WAV file no larger than 128 MiB.');
  }
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE'
    || bytes.readUInt32LE(4) + 8 !== bytes.length) { throw new Error('The WAV RIFF container is invalid or incomplete.'); }
  let formatOffset = -1;
  let formatBytes = 0;
  let dataOffset = -1;
  let dataBytes = 0;
  let cursor = 12;
  while (cursor < bytes.length) {
    if (cursor + 8 > bytes.length) { throw new Error('The WAV contains a truncated chunk header.'); }
    const name = bytes.toString('ascii', cursor, cursor + 4);
    const length = bytes.readUInt32LE(cursor + 4);
    const end = cursor + 8 + length;
    const padded = end + (length % 2);
    if (end > bytes.length || padded > bytes.length) { throw new Error('The WAV contains a truncated data chunk.'); }
    if (name === 'fmt ') {
      if (formatOffset >= 0 || length < 16) { throw new Error('The WAV must contain one valid format chunk.'); }
      formatOffset = cursor + 8; formatBytes = length;
    } else if (name === 'data') {
      if (dataOffset >= 0 || !length) { throw new Error('The WAV must contain one nonempty audio data chunk.'); }
      dataOffset = cursor + 8; dataBytes = length;
    }
    cursor = padded;
  }
  if (formatOffset < 0 || dataOffset < 0) { throw new Error('The WAV is missing its format or audio data.'); }
  let encoding = bytes.readUInt16LE(formatOffset);
  const channels = bytes.readUInt16LE(formatOffset + 2);
  const sampleRate = bytes.readUInt32LE(formatOffset + 4);
  const byteRate = bytes.readUInt32LE(formatOffset + 8);
  const blockAlign = bytes.readUInt16LE(formatOffset + 12);
  const bits = bytes.readUInt16LE(formatOffset + 14);
  if (encoding === 0xfffe) {
    if (formatBytes < 40 || bytes.readUInt16LE(formatOffset + 16) < 22
      || bytes.readUInt16LE(formatOffset + 16) + 18 > formatBytes
      || bytes.readUInt16LE(formatOffset + 18) !== bits) { throw new Error('Unsupported extensible WAV sample layout.'); }
    const guid = bytes.subarray(formatOffset + 24, formatOffset + 40);
    if (!guid.subarray(4).equals(Buffer.from('00001000800000aa00389b71', 'hex'))) {
      throw new Error('Unsupported extensible WAV encoding.');
    }
    encoding = guid.readUInt32LE(0);
    const mask = bytes.readUInt32LE(formatOffset + 20);
    if (mask !== 0 && !(channels === 1 && mask === 4) && !(channels === 2 && mask === 3)) {
      throw new Error('Unsupported WAV channel layout. Use mono or stereo.');
    }
  }
  if (![1, 3].includes(encoding) || (encoding === 1 && ![16, 24, 32].includes(bits)) || (encoding === 3 && bits !== 32)) {
    throw new Error('Use 16/24/32-bit PCM or 32-bit floating-point WAV. Compressed WAV is not supported.');
  }
  if (![1, 2].includes(channels) || sampleRate < 8000 || sampleRate > 96000) {
    throw new Error('Use mono or stereo WAV at a sample rate from 8 to 96 kHz.');
  }
  if (blockAlign !== channels * bits / 8 || byteRate !== sampleRate * blockAlign || dataBytes % blockAlign !== 0) {
    throw new Error('The WAV sample layout or frame alignment is invalid.');
  }
  const frames = dataBytes / blockAlign;
  const duration = frames / sampleRate;
  if (!frames || duration > AUDIO_TIMELINE_SECONDS) { throw new Error('The WAV duration exceeds the two-hour asset limit.'); }
  if (encoding === 3) {
    for (let index = dataOffset; index < dataOffset + dataBytes; index += 4) {
      const sample = bytes.readFloatLE(index);
      if (!Number.isFinite(sample) || Math.abs(sample) > 16) {
        throw new Error('The floating-point WAV contains non-finite or excessive sample values.');
      }
    }
  }
  return { sampleRate, channels: channels as 1 | 2, frames, duration, bytes: bytes.length,
    format: encoding === 3 ? 'float' : 'pcm', bitsPerSample: bits as 16 | 24 | 32, dataOffset, dataBytes };
}
export function inspectAudioDataUrl(value: unknown): EncodedAudio {
  if (typeof value !== 'string' || value.length > Math.ceil(AUDIO_ASSET_BYTES / 3) * 4 + 64) {
    throw new Error('The imported audio exceeds the 128 MiB limit.');
  }
  const match = /^data:audio\/(?:wav|wave|x-wav);base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
  if (!match || !match[1] || match[1].length % 4 !== 0) { throw new Error('Import WAV audio as a base64 data URL.'); }
  const buffer = Buffer.from(match[1], 'base64');
  if (buffer.toString('base64') !== match[1]) { throw new Error('The WAV base64 encoding is invalid.'); }
  return { ...inspectWav(buffer), buffer, mediaType: 'audio/wav' };
}
function readOwnedFile(path: string, maximum: number): Buffer {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry?.isFile() || entry.isSymbolicLink()) { throw new Error('This audio document or asset is missing or unreadable.'); }
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile() || info.size < 1 || info.size > maximum) { throw new Error('This audio file exceeds its size limit.'); }
    const bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = readSync(descriptor, bytes, size, bytes.length - size, null);
      if (!read) { break; }
      size += read;
    }
    if (size !== info.size) { throw new Error('The audio file changed while it was being read.'); }
    return bytes.subarray(0, size);
  } finally { closeSync(descriptor); }
}
function matchesMetadata(asset: AudioAsset, encoded: AudioWaveInfo): boolean {
  return asset.sampleRate === encoded.sampleRate && asset.channels === encoded.channels && asset.frames === encoded.frames
    && asset.bitsPerSample === encoded.bitsPerSample && asset.format === encoded.format && asset.bytes === encoded.bytes
    && Math.abs(asset.duration - encoded.duration) < 1e-9;
}

/** Only main owns this writer. A document id and revision are required for every existing edit. */
export class AudioDocumentStore {
  constructor(private readonly root: string | (() => string)) {}
  private directory(...parts: string[]): string {
    let path = typeof this.root === 'function' ? this.root() : this.root;
    ensurePrivateDirectory(path);
    for (const part of parts) { path = join(path, part); ensurePrivateDirectory(path); }
    return path;
  }
  private file(id: string): string { return join(this.directory('documents'), `${audioId(id)}.json`); }
  private assetPath(id: string, assetId: string): string { return join(this.directory('assets', audioId(id)), audioAssetId(assetId)); }
  private load(id: string): StoredAudio {
    const bytes = readOwnedFile(this.file(id), STORE_BYTES);
    let raw: Record<string, unknown>;
    try { raw = object(JSON.parse(bytes.toString('utf8'))); }
    catch { throw new Error('This Audio session could not be read. Its saved contents have been preserved.'); }
    if (raw.version !== 1 || !Array.isArray(raw.undo) || !Array.isArray(raw.redo)
      || raw.undo.length > HISTORY_LIMIT || raw.redo.length > HISTORY_LIMIT) { throw new Error('Unsupported Audio session storage format.'); }
    const document = validateAudioDocument(raw.document);
    const undo = raw.undo.map(validateAudioDocument);
    const redo = raw.redo.map(validateAudioDocument);
    if ([document, ...undo, ...redo].some((entry) => entry.id !== id)) { throw new Error('Audio session identities do not match.'); }
    if (jsonBytes(document) > AUDIO_DOCUMENT_BYTES || jsonBytes(undo) + jsonBytes(redo) > HISTORY_BYTES) {
      throw new Error('The Audio session exceeds its storage budget.');
    }
    return { version: 1, document, undo, redo };
  }
  private view(state: StoredAudio): AudioDocumentView { return { document: state.document, canUndo: !!state.undo.length, canRedo: !!state.redo.length }; }
  private checkRevision(state: StoredAudio, revision: number): void {
    if (!Number.isSafeInteger(revision) || state.document.revision !== revision) {
      throw new Error('This Audio session changed in another editor or agent turn. Reload it before applying this edit.');
    }
  }
  private save(state: StoredAudio): AudioDocumentView {
    if (jsonBytes(state.document) > AUDIO_DOCUMENT_BYTES) { throw new Error('This Audio session reached its document size limit.'); }
    state.undo = state.undo.slice(-HISTORY_LIMIT); state.redo = state.redo.slice(-HISTORY_LIMIT);
    while (jsonBytes(state.undo) + jsonBytes(state.redo) > HISTORY_BYTES) {
      if (state.undo.length) { state.undo.shift(); } else { state.redo.shift(); }
    }
    writePrivateFileAtomic(this.file(state.document.id), JSON.stringify(state));
    this.discardUnusedAssets(state);
    return this.view(state);
  }
  private discardUnusedAssets(state: StoredAudio): void {
    const retained = new Set([state.document, ...state.undo, ...state.redo].flatMap((entry) => entry.assets.map((asset) => asset.id)));
    try {
      const path = this.directory('assets', state.document.id);
      for (const name of readdirSync(path)) {
        if (/^asset-[a-f0-9]{64}\.wav$/.test(name) && !retained.has(name)) { rmSync(join(path, name), { force: true }); }
      }
    } catch { console.warn('[audio] unused asset cleanup failed after saving the session.'); }
  }
  private validateAssets(document: AudioDocument): void {
    for (const asset of document.assets) {
      const stats = lstatSync(this.assetPath(document.id, asset.id), { throwIfNoEntry: false });
      if (!stats?.isFile() || stats.isSymbolicLink() || stats.size !== asset.bytes) {
        throw new Error('This session refers to a missing or damaged owned WAV asset.');
      }
    }
  }
  list(): AudioDocumentSummary[] {
    const result: AudioDocumentSummary[] = [];
    for (const name of readdirSync(this.directory('documents')).filter((entry) => entry.endsWith('.json')).slice(0, 1000)) {
      try { result.push(summarizeAudioDocument(this.load(name.slice(0, -5)).document)); }
      catch { /* Preserve unreadable sessions for recovery without hiding the rest. */ }
    }
    return result.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }
  create(options: AudioCreateOptions = {}): AudioDocumentView {
    return this.save({ version: 1, document: emptyAudioDocument(`audio-${randomUUID()}`, options), undo: [], redo: [] });
  }
  read(id: string): AudioDocumentView { return this.view(this.load(audioId(id))); }
  edit(id: string, revision: number, edits: readonly AudioEdit[]): AudioDocumentView {
    const previous = this.load(audioId(id)); this.checkRevision(previous, revision);
    const document = applyAudioEdits(previous.document, edits); this.validateAssets(document);
    return this.save({ version: 1, document, undo: [...previous.undo, previous.document], redo: [] });
  }
  private travel(id: string, revision: number, direction: 'undo' | 'redo'): AudioDocumentView {
    const state = this.load(audioId(id)); this.checkRevision(state, revision);
    const snapshot = state[direction].pop();
    if (!snapshot) { return this.view(state); }
    (direction === 'undo' ? state.redo : state.undo).push(state.document);
    state.document = { ...snapshot, revision: revision + 1, updatedAt: new Date().toISOString() };
    this.validateAssets(state.document); return this.save(state);
  }
  undo(id: string, revision: number): AudioDocumentView { return this.travel(id, revision, 'undo'); }
  redo(id: string, revision: number): AudioDocumentView { return this.travel(id, revision, 'redo'); }
  remove(id: string): AudioDocumentSummary[] {
    this.load(audioId(id)); rmSync(this.file(id));
    const path = join(this.directory('assets'), id);
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats?.isSymbolicLink()) { rmSync(path); } else if (stats?.isDirectory()) { rmSync(path, { recursive: true }); }
    return this.list();
  }
  importAudio(id: string, revision: number, audio: AudioImport): AudioDocumentView {
    const previous = this.load(audioId(id)); this.checkRevision(previous, revision);
    if (!audio || typeof audio.name !== 'string' || !audio.name.trim() || audio.name.length > 160) {
      throw new Error('The imported audio needs a name of 1–160 characters.');
    }
    const encoded = inspectAudioDataUrl(audio.dataUrl);
    const assetId = `asset-${createHash('sha256').update(encoded.buffer).digest('hex')}.wav`;
    const asset: AudioAsset = { id: assetId, name: audio.name.trim(), sampleRate: encoded.sampleRate, channels: encoded.channels,
      frames: encoded.frames, duration: encoded.duration, bytes: encoded.bytes, format: encoded.format, bitsPerSample: encoded.bitsPerSample };
    const document = structuredClone(previous.document);
    if (!document.assets.some((entry) => entry.id === assetId)) { document.assets.push(asset); }
    let trackId = audio.trackId;
    if (trackId === undefined) {
      if (!document.tracks.length) { document.tracks.push(newAudioTrack(`track-${randomUUID()}`, 'Track 1')); }
      trackId = document.tracks[0].id;
    }
    if (!document.tracks.some((entry) => entry.id === trackId)) { throw new Error('The selected track no longer exists. Choose another track.'); }
    const next = applyAudioEdits(document, [{ op: 'add-clip', clip: { id: `clip-${randomUUID()}`, name: asset.name,
      trackId, assetId, start: audio.start ?? 0, offset: 0, duration: asset.duration, gain: 1, fadeIn: 0, fadeOut: 0 } }]);
    if (jsonBytes(next) > AUDIO_DOCUMENT_BYTES) { throw new Error('This Audio session reached its document size limit.'); }
    const path = this.assetPath(id, assetId);
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing && (!existing.isFile() || existing.isSymbolicLink())) { throw new Error('The audio asset path is not an owned file.'); }
    if (existing && !readOwnedFile(path, AUDIO_ASSET_BYTES).equals(encoded.buffer)) { throw new Error('The existing audio asset has changed or is damaged.'); }
    if (!existing) { writePrivateFileAtomic(path, encoded.buffer); }
    try { return this.save({ version: 1, document: next, undo: [...previous.undo, previous.document], redo: [] }); }
    catch (error) { if (!existing) { rmSync(path, { force: true }); } throw error; }
  }
  readAsset(id: string, assetId: string): string {
    const state = this.load(audioId(id)); audioAssetId(assetId);
    const asset = [state.document, ...state.undo, ...state.redo].flatMap((entry) => entry.assets).find((entry) => entry.id === assetId);
    if (!asset) { throw new Error('This audio asset does not belong to the session.'); }
    const bytes = readOwnedFile(this.assetPath(id, assetId), AUDIO_ASSET_BYTES);
    if (`asset-${createHash('sha256').update(bytes).digest('hex')}.wav` !== assetId
      || !matchesMetadata(asset, inspectWav(bytes))) { throw new Error('The WAV asset has changed or its metadata is damaged.'); }
    return `data:audio/wav;base64,${bytes.toString('base64')}`;
  }
  exportDocument(id: string): string {
    const document = this.load(audioId(id)).document;
    const assets: Record<string, string> = {};
    let size = jsonBytes(document);
    for (const asset of document.assets) {
      if (size + Math.ceil(asset.bytes / 3) * 4 + 100 > AUDIO_PORTABLE_BYTES - 4096) {
        throw new Error('This session exceeds the 192 MiB portable project limit.');
      }
      assets[asset.id] = this.readAsset(id, asset.id); size += assets[asset.id].length + 100;
    }
    return JSON.stringify({ format: 'antimatter-audio', version: 1, document, assets });
  }
  importDocument(json: string): AudioDocumentView {
    if (typeof json !== 'string' || Buffer.byteLength(json) > AUDIO_PORTABLE_BYTES) { throw new Error('The Audio project exceeds its 192 MiB import limit.'); }
    let raw: Record<string, unknown>;
    try { raw = object(JSON.parse(json)); } catch { throw new Error('This file is not a readable Audio project.'); }
    if (raw.format !== 'antimatter-audio' || raw.version !== 1) { throw new Error('Unsupported Antimatter Audio project format.'); }
    const imported = validateAudioDocument(raw.document);
    const payload = object(raw.assets);
    const references = new Set(imported.assets.map((asset) => asset.id));
    if (Object.keys(payload).length !== references.size || Object.keys(payload).some((key) => !references.has(key))) {
      throw new Error('The project must contain exactly its declared audio assets.');
    }
    const encoded = new Map<string, Buffer>();
    for (const asset of imported.assets) {
      const wave = inspectAudioDataUrl(payload[asset.id]);
      if (`asset-${createHash('sha256').update(wave.buffer).digest('hex')}.wav` !== asset.id || !matchesMetadata(asset, wave)) {
        throw new Error('A portable WAV asset failed its integrity or metadata check.');
      }
      encoded.set(asset.id, wave.buffer);
    }
    const now = new Date().toISOString();
    const document = { ...imported, id: `audio-${randomUUID()}`, revision: 0, createdAt: now, updatedAt: now };
    if (jsonBytes(document) > AUDIO_DOCUMENT_BYTES) { throw new Error('This session exceeds its document size limit.'); }
    try {
      for (const [assetId, buffer] of encoded) { writePrivateFileAtomic(this.assetPath(document.id, assetId), buffer); }
      return this.save({ version: 1, document, undo: [], redo: [] });
    } catch (error) {
      rmSync(join(this.directory('assets'), document.id), { recursive: true, force: true }); throw error;
    }
  }
}

let customRoot: string | null = null;
const store = new AudioDocumentStore(() => customRoot ?? join(universesRoot(), 'audio'));
export function useRoot(path: string): void { customRoot = path; }
export const list = (): AudioDocumentSummary[] => store.list();
export const create = (options: AudioCreateOptions = {}): AudioDocumentView => store.create(options);
export const read = (id: string): AudioDocumentView => store.read(id);
export const edit = (id: string, revision: number, edits: readonly AudioEdit[]): AudioDocumentView => store.edit(id, revision, edits);
export const undo = (id: string, revision: number): AudioDocumentView => store.undo(id, revision);
export const redo = (id: string, revision: number): AudioDocumentView => store.redo(id, revision);
export const remove = (id: string): AudioDocumentSummary[] => store.remove(id);
export const importAudio = (id: string, revision: number, audio: AudioImport): AudioDocumentView => store.importAudio(id, revision, audio);
export const readAsset = (id: string, assetId: string): string => store.readAsset(id, assetId);
export const importDocument = (json: string): AudioDocumentView => store.importDocument(json);
export const exportDocument = (id: string): string => store.exportDocument(id);

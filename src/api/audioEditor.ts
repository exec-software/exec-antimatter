/** Non-destructive Audio sessions. Timeline and source positions are seconds; gains are linear. */
export const AUDIO_TRACK_LIMIT = 32;
export const AUDIO_CLIP_LIMIT = 1024;
export const AUDIO_ASSET_LIMIT = 128;
export const AUDIO_TIMELINE_SECONDS = 7200;
export const AUDIO_ASSET_BYTES = 128 * 1024 * 1024;
export const AUDIO_TOTAL_ASSET_BYTES = 512 * 1024 * 1024;
export const AUDIO_DECODED_SAMPLE_LIMIT = 134_217_728;
export const AUDIO_DOCUMENT_BYTES = 2 * 1024 * 1024;
export const AUDIO_PORTABLE_BYTES = 192 * 1024 * 1024;
export const AUDIO_EXPORT_SECONDS = 600;

export interface AudioTrack {
  id: string; name: string; color: string;
  gain: number; pan: number; mute: boolean; solo: boolean;
}
export interface AudioAsset {
  id: string; name: string; sampleRate: number; channels: 1 | 2; frames: number;
  duration: number; bytes: number; format: 'pcm' | 'float'; bitsPerSample: 16 | 24 | 32;
}
export interface AudioClip {
  id: string; name: string; trackId: string; assetId: string;
  start: number; offset: number; duration: number;
  gain: number; fadeIn: number; fadeOut: number;
}
export interface AudioDocument {
  version: 1; id: string; revision: number; title: string;
  tempo: number; timeSignature: { numerator: number; denominator: number }; masterGain: number;
  tracks: AudioTrack[]; clips: AudioClip[]; assets: AudioAsset[];
  createdAt: string; updatedAt: string;
}
export interface AudioDocumentView { document: AudioDocument; canUndo: boolean; canRedo: boolean }
export interface AudioDocumentSummary {
  id: string; title: string; tempo: number; trackCount: number; clipCount: number; duration: number; updatedAt: string;
}
export interface AudioCreateOptions { title?: string; tempo?: number }
export interface AudioImport { name: string; dataUrl: string; trackId?: string; start?: number }
export type AudioTrackPatch = Partial<Omit<AudioTrack, 'id'>>;
export type AudioClipPatch = Partial<Omit<AudioClip, 'id' | 'assetId'>>;
export type AudioEdit =
  | { op: 'set-document'; title?: string; tempo?: number; timeSignature?: AudioDocument['timeSignature']; masterGain?: number }
  | { op: 'add-track'; track: AudioTrack; beforeId?: string | null }
  | { op: 'update-track'; trackId: string; patch: AudioTrackPatch }
  | { op: 'remove-track'; trackId: string }
  | { op: 'reorder-track'; trackId: string; beforeId: string | null }
  | { op: 'add-clip'; clip: AudioClip }
  | { op: 'update-clip'; clipId: string; patch: AudioClipPatch }
  | { op: 'remove-clip'; clipId: string }
  /** `at` is timeline time; split boundaries inside an active fade are refused. */
  | { op: 'split-clip'; clipId: string; at: number; newClipId: string }
  | { op: 'duplicate-clip'; clipId: string; newClipId: string; start?: number; trackId?: string }
  | { op: 'remove-asset'; assetId: string };

export interface AudioEditorAPI {
  list(): Promise<AudioDocumentSummary[]>;
  create(options: AudioCreateOptions): Promise<AudioDocumentView>;
  read(documentId: string): Promise<AudioDocumentView>;
  edit(documentId: string, revision: number, edits: AudioEdit[]): Promise<AudioDocumentView>;
  undo(documentId: string, revision: number): Promise<AudioDocumentView>;
  redo(documentId: string, revision: number): Promise<AudioDocumentView>;
  remove(documentId: string): Promise<AudioDocumentSummary[]>;
  importAudio(documentId: string, revision: number, audio: AudioImport): Promise<AudioDocumentView>;
  readAsset(documentId: string, assetId: string): Promise<string>;
  importDocument(json: string): Promise<AudioDocumentView>;
  exportDocument(documentId: string): Promise<string>;
  chooseAudio(documentId: string, revision: number, trackId?: string, start?: number): Promise<AudioDocumentView | null>;
  importProject(): Promise<AudioDocumentView | null>;
  exportProject(documentId: string): Promise<boolean>;
  exportWav(name: string, dataUrl: string): Promise<boolean>;
  activity(state: { playing: boolean; exporting: boolean }): Promise<void>;
  onChanged(callback: (event: { documentId: string | null }) => void): () => void;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new Error(`${label} must be an object.`); }
  return value as Record<string, unknown>;
}
function number(value: unknown, label: string, low: number, high: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high || (integer && !Number.isInteger(value))) {
    throw new Error(`${label} must be ${integer ? 'a whole number' : 'a number'} from ${low} to ${high}.`);
  }
  return value;
}
function text(value: unknown, label: string, limit = 160): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) { throw new Error(`${label} needs 1–${limit} characters.`); }
  return value;
}
function flag(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') { throw new Error(`${label} must be true or false.`); }
  return value;
}
function keys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) { throw new Error('This audio edit contains an unsupported field.'); }
}
export function audioId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value)) { throw new Error('Invalid audio document, track, or clip id.'); }
  return value;
}
export function audioAssetId(value: unknown): string {
  if (typeof value !== 'string' || !/^asset-[a-f0-9]{64}\.wav$/.test(value)) { throw new Error('Invalid audio asset id.'); }
  return value;
}
export function validateAudioTrack(value: unknown): AudioTrack {
  const raw = object(value, 'Track');
  if (typeof raw.color !== 'string' || !/^#[a-f0-9]{6}$/i.test(raw.color)) { throw new Error('Track color must use #rrggbb.'); }
  return { id: audioId(raw.id), name: text(raw.name, 'Track name'), color: raw.color.toLowerCase(),
    gain: number(raw.gain, 'Track gain', 0, 2), pan: number(raw.pan, 'Track pan', -1, 1),
    mute: flag(raw.mute, 'Track mute'), solo: flag(raw.solo, 'Track solo') };
}
export function validateAudioAsset(value: unknown): AudioAsset {
  const raw = object(value, 'Asset');
  if (raw.format !== 'pcm' && raw.format !== 'float') { throw new Error('Unsupported audio asset format.'); }
  if (![16, 24, 32].includes(raw.bitsPerSample as number) || (raw.format === 'float' && raw.bitsPerSample !== 32)) {
    throw new Error('Audio assets must be 16/24/32-bit PCM or 32-bit float WAV.');
  }
  const sampleRate = number(raw.sampleRate, 'Sample rate', 8000, 96000, true);
  const frames = number(raw.frames, 'Frame count', 1, AUDIO_DECODED_SAMPLE_LIMIT, true);
  const duration = number(raw.duration, 'Asset duration', 1 / 96000, AUDIO_TIMELINE_SECONDS);
  if (Math.abs(duration - frames / sampleRate) > 1e-9) { throw new Error('Audio duration does not match its frame count.'); }
  return { id: audioAssetId(raw.id), name: text(raw.name, 'Asset name'), sampleRate,
    channels: number(raw.channels, 'Channel count', 1, 2, true) as 1 | 2, frames, duration,
    bytes: number(raw.bytes, 'Audio asset size', 44, AUDIO_ASSET_BYTES, true),
    format: raw.format, bitsPerSample: raw.bitsPerSample as AudioAsset['bitsPerSample'] };
}
export function validateAudioClip(value: unknown): AudioClip {
  const raw = object(value, 'Clip');
  const duration = number(raw.duration, 'Clip duration', 1 / 96000, AUDIO_TIMELINE_SECONDS);
  const fadeIn = number(raw.fadeIn, 'Fade in', 0, duration);
  const fadeOut = number(raw.fadeOut, 'Fade out', 0, duration);
  if (fadeIn + fadeOut > duration + 1e-9) { throw new Error('Clip fades cannot overlap.'); }
  const start = number(raw.start, 'Clip start', 0, AUDIO_TIMELINE_SECONDS);
  if (start + duration > AUDIO_TIMELINE_SECONDS + 1e-9) { throw new Error('The clip extends beyond the two-hour session limit.'); }
  return { id: audioId(raw.id), name: text(raw.name, 'Clip name'), trackId: audioId(raw.trackId), assetId: audioAssetId(raw.assetId),
    start, offset: number(raw.offset, 'Source offset', 0, AUDIO_TIMELINE_SECONDS), duration,
    gain: number(raw.gain, 'Clip gain', 0, 2), fadeIn, fadeOut };
}
export function validateAudioDocument(value: unknown): AudioDocument {
  const raw = object(value, 'Audio session');
  if (raw.version !== 1) { throw new Error('Unsupported Audio session version.'); }
  if (!Array.isArray(raw.tracks) || raw.tracks.length > AUDIO_TRACK_LIMIT
    || !Array.isArray(raw.clips) || raw.clips.length > AUDIO_CLIP_LIMIT
    || !Array.isArray(raw.assets) || raw.assets.length > AUDIO_ASSET_LIMIT) { throw new Error('This Audio session exceeds its track, clip, or asset limit.'); }
  const tracks = raw.tracks.map(validateAudioTrack);
  const clips = raw.clips.map(validateAudioClip);
  const assets = raw.assets.map(validateAudioAsset);
  for (const entries of [tracks, clips, assets]) {
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length) { throw new Error('Audio ids must be unique within each collection.'); }
  }
  const assetMap = new Map(assets.map((asset) => [asset.id, asset]));
  for (const clip of clips) {
    if (!tracks.some((track) => track.id === clip.trackId)) { throw new Error('A clip refers to a missing track.'); }
    const asset = assetMap.get(clip.assetId);
    if (!asset) { throw new Error('A clip refers to a missing audio asset.'); }
    if (clip.offset + clip.duration > asset.duration + 1e-7) { throw new Error('A clip extends beyond its source audio.'); }
    if (clip.duration < 1 / asset.sampleRate - 1e-9) { throw new Error('A clip must contain at least one source sample.'); }
  }
  if (assets.reduce((sum, asset) => sum + asset.bytes, 0) > AUDIO_TOTAL_ASSET_BYTES
    || assets.reduce((sum, asset) => sum + asset.frames * asset.channels, 0) > AUDIO_DECODED_SAMPLE_LIMIT) {
    throw new Error('This session exceeds its audio asset or decoded sample budget.');
  }
  const signature = object(raw.timeSignature, 'Time signature');
  if (![1, 2, 4, 8, 16].includes(signature.denominator as number)) { throw new Error('Time signature denominator must be 1, 2, 4, 8, or 16.'); }
  return { version: 1, id: audioId(raw.id), revision: number(raw.revision, 'Revision', 0, Number.MAX_SAFE_INTEGER, true),
    title: text(raw.title, 'Session title'), tempo: number(raw.tempo, 'Tempo', 20, 300), masterGain: number(raw.masterGain, 'Master gain', 0, 2),
    timeSignature: { numerator: number(signature.numerator, 'Time signature numerator', 1, 32, true), denominator: signature.denominator as number },
    tracks, clips, assets, createdAt: text(raw.createdAt, 'Creation date', 64), updatedAt: text(raw.updatedAt, 'Update date', 64) };
}
export function newAudioTrack(id: string, name = 'Track', color = '#8b7cf8'): AudioTrack {
  return validateAudioTrack({ id, name, color, gain: 1, pan: 0, mute: false, solo: false });
}
export function emptyAudioDocument(id: string, options: AudioCreateOptions = {}): AudioDocument {
  const raw = object(options, 'New Audio session');
  const now = new Date().toISOString();
  return validateAudioDocument({ version: 1, id, revision: 0, title: raw.title ?? 'Untitled session', tempo: raw.tempo ?? 120,
    masterGain: 1, timeSignature: { numerator: 4, denominator: 4 }, tracks: [newAudioTrack('track-1', 'Track 1')], clips: [], assets: [], createdAt: now, updatedAt: now });
}
export function audioDuration(document: AudioDocument): number { return Math.max(0, ...document.clips.map((clip) => clip.start + clip.duration)); }
export function summarizeAudioDocument(document: AudioDocument): AudioDocumentSummary {
  return { id: document.id, title: document.title, tempo: document.tempo, trackCount: document.tracks.length,
    clipCount: document.clips.length, duration: audioDuration(document), updatedAt: document.updatedAt };
}

/** An entire transaction validates before anything reaches disk; rejected batches leave no partial edits. */
export function applyAudioEdits(document: AudioDocument, edits: readonly AudioEdit[]): AudioDocument {
  if (!Array.isArray(edits) || !edits.length || edits.length > 100) { throw new Error('Supply between 1 and 100 audio edits.'); }
  const next = structuredClone(document);
  const track = (id: unknown): AudioTrack => {
    const found = next.tracks.find((entry) => entry.id === audioId(id));
    if (!found) { throw new Error('This track no longer exists. Read the session again.'); }
    return found;
  };
  const clip = (id: unknown): AudioClip => {
    const found = next.clips.find((entry) => entry.id === audioId(id));
    if (!found) { throw new Error('This clip no longer exists. Read the session again.'); }
    return found;
  };
  for (const value of edits) {
    const edit = object(value, 'Audio edit');
    switch (edit.op) {
      case 'set-document': {
        keys(edit, ['op', 'title', 'tempo', 'timeSignature', 'masterGain']);
        for (const name of ['title', 'tempo', 'timeSignature', 'masterGain'] as const) {
          if (edit[name] !== undefined) { Object.assign(next, { [name]: edit[name] }); }
        }
        break;
      }
      case 'add-track': {
        keys(edit, ['op', 'track', 'beforeId']);
        const added = validateAudioTrack(edit.track);
        if (next.tracks.some((entry) => entry.id === added.id)) { throw new Error('That track id already exists.'); }
        const index = edit.beforeId == null ? next.tracks.length : next.tracks.indexOf(track(edit.beforeId));
        next.tracks.splice(index, 0, added); break;
      }
      case 'update-track': {
        keys(edit, ['op', 'trackId', 'patch']);
        const patch = object(edit.patch, 'Track changes'); keys(patch, ['name', 'color', 'gain', 'pan', 'mute', 'solo']);
        Object.assign(track(edit.trackId), patch); break;
      }
      case 'remove-track': {
        keys(edit, ['op', 'trackId']); const removed = track(edit.trackId);
        next.tracks = next.tracks.filter((entry) => entry !== removed);
        next.clips = next.clips.filter((entry) => entry.trackId !== removed.id); break;
      }
      case 'reorder-track': {
        keys(edit, ['op', 'trackId', 'beforeId']); const moved = track(edit.trackId);
        if (edit.beforeId === moved.id) { break; }
        if (edit.beforeId !== null) { track(edit.beforeId); }
        next.tracks = next.tracks.filter((entry) => entry !== moved);
        const index = edit.beforeId === null ? next.tracks.length : next.tracks.findIndex((entry) => entry.id === edit.beforeId);
        next.tracks.splice(index, 0, moved); break;
      }
      case 'add-clip': keys(edit, ['op', 'clip']); next.clips.push(validateAudioClip(edit.clip)); break;
      case 'update-clip': {
        keys(edit, ['op', 'clipId', 'patch']); const patch = object(edit.patch, 'Clip changes');
        keys(patch, ['name', 'trackId', 'start', 'offset', 'duration', 'gain', 'fadeIn', 'fadeOut']);
        Object.assign(clip(edit.clipId), patch); break;
      }
      case 'remove-clip': {
        keys(edit, ['op', 'clipId']); const removed = clip(edit.clipId);
        next.clips = next.clips.filter((entry) => entry !== removed); break;
      }
      case 'duplicate-clip': {
        keys(edit, ['op', 'clipId', 'newClipId', 'start', 'trackId']); const copied = clip(edit.clipId);
        next.clips.push({ ...copied, id: audioId(edit.newClipId), name: `${copied.name.slice(0, 155)} copy`,
          start: edit.start === undefined ? copied.start + copied.duration : edit.start as number,
          trackId: edit.trackId === undefined ? copied.trackId : audioId(edit.trackId) }); break;
      }
      case 'split-clip': {
        keys(edit, ['op', 'clipId', 'at', 'newClipId']); const original = clip(edit.clipId);
        const split = number(edit.at, 'Split position', 0, AUDIO_TIMELINE_SECONDS) - original.start;
        if (split <= 0 || split >= original.duration) { throw new Error('Split inside the selected clip.'); }
        if (split < original.fadeIn || split > original.duration - original.fadeOut) {
          throw new Error('Split outside the clip fades, or shorten the fade first.');
        }
        const right: AudioClip = { ...original, id: audioId(edit.newClipId), start: original.start + split,
          offset: original.offset + split, duration: original.duration - split, fadeIn: 0 };
        original.duration = split; original.fadeOut = 0;
        next.clips.push(right); break;
      }
      case 'remove-asset': {
        keys(edit, ['op', 'assetId']); const id = audioAssetId(edit.assetId);
        if (next.clips.some((entry) => entry.assetId === id)) { throw new Error('Remove the clips using this asset first.'); }
        if (!next.assets.some((entry) => entry.id === id)) { throw new Error('This audio asset no longer exists.'); }
        next.assets = next.assets.filter((entry) => entry.id !== id); break;
      }
      default: throw new Error('Unsupported audio edit operation.');
    }
  }
  return validateAudioDocument({ ...next, revision: document.revision + 1, updatedAt: new Date().toISOString() });
}

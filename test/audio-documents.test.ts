import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyAudioEdits, audioDuration, emptyAudioDocument, newAudioTrack, validateAudioDocument,
  type AudioEdit } from '../src/api/audioEditor';
import { AudioDocumentStore, inspectAudioDataUrl, inspectWav } from '../src/main/audioDocuments';

function wave(options: { channels?: number; bits?: number; format?: number; sampleRate?: number; seconds?: number; extensible?: boolean } = {}): Buffer {
  const channels = options.channels ?? 2;
  const bits = options.bits ?? 16;
  const format = options.format ?? 1;
  const sampleRate = options.sampleRate ?? 8000;
  const frames = Math.round(sampleRate * (options.seconds ?? 1));
  const block = channels * bits / 8;
  const formatBytes = options.extensible ? 40 : 16;
  const offset = 12 + 8 + formatBytes + 8;
  const dataBytes = frames * block;
  const bytes = Buffer.alloc(offset + dataBytes + (dataBytes % 2));
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(formatBytes, 16); bytes.writeUInt16LE(options.extensible ? 0xfffe : format, 20);
  bytes.writeUInt16LE(channels, 22); bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * block, 28);
  bytes.writeUInt16LE(block, 32); bytes.writeUInt16LE(bits, 34);
  if (options.extensible) {
    bytes.writeUInt16LE(22, 36); bytes.writeUInt16LE(bits, 38); bytes.writeUInt32LE(channels === 1 ? 4 : 3, 40);
    bytes.writeUInt32LE(format, 44); Buffer.from('00001000800000aa00389b71', 'hex').copy(bytes, 48);
  }
  bytes.write('data', offset - 8); bytes.writeUInt32LE(dataBytes, offset - 4);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const location = offset + frame * block + channel * bits / 8;
      const sample = Math.sin(frame / sampleRate * Math.PI * 2 * 220) * 0.5;
      if (format === 3 && bits === 32) { bytes.writeFloatLE(sample, location); }
      else if (bits === 16) { bytes.writeInt16LE(Math.round(sample * 32767), location); }
      else if (bits === 24) { bytes.writeIntLE(Math.round(sample * 8388607), location, 3); }
      else if (bits === 32) { bytes.writeInt32LE(Math.round(sample * 2147483647), location); }
    }
  }
  return bytes;
}
const encoded = (bytes = wave()): string => `data:audio/wav;base64,${bytes.toString('base64')}`;
function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-audio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, store: new AudioDocumentStore(root) };
}
function withClip(t: test.TestContext) {
  const context = fixture(t);
  const created = context.store.create({ title: 'Audio test' });
  const view = context.store.importAudio(created.document.id, 0, { name: 'Tone', dataUrl: encoded(wave({ seconds: 2 })), start: 1 });
  return { ...context, view, id: view.document.id, clipId: view.document.clips[0].id };
}

test('WAV inspection validates supported sample formats, extensible subtypes, rates and durations', () => {
  for (const options of [{ bits: 16 }, { bits: 24, channels: 1 }, { bits: 32 }, { bits: 32, format: 3 },
    { bits: 16, extensible: true }, { bits: 32, format: 3, extensible: true, channels: 1 }]) {
    const source = wave(options);
    const parsed = inspectWav(source);
    assert.equal(parsed.duration, 1); assert.equal(parsed.frames, 8000);
    assert.equal(parsed.bytes, source.length); assert.equal(parsed.bitsPerSample, options.bits);
    assert.equal(inspectAudioDataUrl(encoded(source)).buffer.compare(source), 0);
  }
});

test('truncated, ambiguous, unsupported and unsafe floating-point WAV files are refused', () => {
  assert.throws(() => inspectWav(wave().subarray(0, -1)), /RIFF/);
  const aligned = wave(); aligned.writeUInt16LE(6, 32); assert.throws(() => inspectWav(aligned), /alignment/);
  const chunk = wave(); chunk.writeUInt32LE(0xffffffff, 40); assert.throws(() => inspectWav(chunk), /truncated/);
  const badRate = wave(); badRate.writeUInt32LE(192000, 24); assert.throws(() => inspectWav(badRate), /96 kHz/);
  const compressed = wave(); compressed.writeUInt16LE(6, 20); assert.throws(() => inspectWav(compressed), /Compressed/);
  for (const sample of [NaN, Infinity, -Infinity, 100]) {
    const floating = wave({ bits: 32, format: 3 }); floating.writeFloatLE(sample, 44);
    assert.throws(() => inspectWav(floating), /non-finite or excessive/);
  }
  const duplicate = Buffer.concat([wave(), Buffer.from('data\x00\x00\x00\x00')]);
  duplicate.writeUInt32LE(duplicate.length - 8, 4); assert.throws(() => inspectWav(duplicate), /one nonempty/);
  assert.throws(() => inspectAudioDataUrl('file:///tmp/audio.wav'), /data URL/);
  assert.throws(() => inspectAudioDataUrl(encoded().replace(/=$/, '')), /encoding|data URL/);
});

test('WAV unknown chunks and odd-byte PCM data follow RIFF padding without shifting sample metadata', () => {
  const source = wave({ channels: 1, bits: 24, seconds: 1 / 8000 });
  assert.equal(inspectWav(source).frames, 1);
  const junk = Buffer.from('JUNK\x03\x00\x00\x00abc\x00', 'binary');
  const inserted = Buffer.concat([source.subarray(0, 12), junk, source.subarray(12)]);
  inserted.writeUInt32LE(inserted.length - 8, 4);
  const metadata = inspectWav(inserted); assert.equal(metadata.dataOffset, 56); assert.equal(metadata.frames, 1);
});

test('track and clip transactions preserve sources while moving, trimming, fading, splitting and duplicating', (t) => {
  const { store, id, view, clipId } = withClip(t);
  const assetId = view.document.clips[0].assetId;
  const next = store.edit(id, 1, [
    { op: 'add-track', track: newAudioTrack('drums', 'Drums') },
    { op: 'update-track', trackId: 'drums', patch: { gain: 0.7, pan: -0.25, solo: true } },
    { op: 'update-clip', clipId, patch: { start: 2, offset: 0.25, duration: 1.5, fadeIn: 0.1, fadeOut: 0.2, trackId: 'drums' } },
    { op: 'split-clip', clipId, at: 2.75, newClipId: 'right' },
    { op: 'duplicate-clip', clipId: 'right', newClipId: 'copy', start: 4 },
  ]);
  assert.equal(next.document.clips.length, 3);
  const left = next.document.clips.find((clip) => clip.id === clipId)!;
  const right = next.document.clips.find((clip) => clip.id === 'right')!;
  assert.deepEqual([left.duration, left.offset, left.fadeIn, left.fadeOut], [0.75, 0.25, 0.1, 0]);
  assert.deepEqual([right.start, right.duration, right.offset, right.fadeIn, right.fadeOut], [2.75, 0.75, 1, 0, 0.2]);
  assert.equal(next.document.clips[2].assetId, assetId);
  assert.equal(audioDuration(next.document), 4.75);
  assert.equal(store.readAsset(id, assetId), encoded(wave({ seconds: 2 })));
  assert.throws(() => store.edit(id, 2, [{ op: 'split-clip', clipId, at: 2.05, newClipId: 'bad' }]), /outside the clip fades/);
});

test('invalid edits, stale revisions, and missing tracks fail atomically', (t) => {
  const { store, id, view, clipId } = withClip(t);
  for (const edits of [
    [{ op: 'set-document', title: 'Should not persist' }, { op: 'update-clip', clipId, patch: { duration: 100 } }],
    [{ op: 'update-clip', clipId, patch: { trackId: 'gone' } }],
    [{ op: 'update-clip', clipId, patch: { gain: NaN } }],
    [{ op: 'update-track', trackId: 'track-1', patch: { gain: 5 } }],
    [{ op: 'set-document', tempo: 1 }],
    [{ op: 'remove-clip', clipId: 'missing' }],
  ] as AudioEdit[][]) { assert.throws(() => store.edit(id, 1, edits)); assert.deepEqual(store.read(id), view); }
  assert.throws(() => store.edit(id, 0, [{ op: 'set-document', title: 'Stale' }]), /changed/);
  assert.throws(() => store.importAudio(id, 1, { name: 'Tone', dataUrl: encoded(), trackId: 'missing' }), /no longer exists/);
  assert.deepEqual(store.read(id), view);
});

test('track ordering and removal change only that track and its clips; undo/redo survives reopen', (t) => {
  const { store, root, id, clipId } = withClip(t);
  let view = store.edit(id, 1, [{ op: 'add-track', track: newAudioTrack('other') },
    { op: 'duplicate-clip', clipId, newClipId: 'other-clip', trackId: 'other', start: 10 },
    { op: 'reorder-track', trackId: 'other', beforeId: 'track-1' }]);
  assert.deepEqual(view.document.tracks.map((track) => track.id), ['other', 'track-1']);
  view = store.edit(id, 2, [{ op: 'remove-track', trackId: 'track-1' }]);
  assert.deepEqual(view.document.clips.map((clip) => clip.id), ['other-clip']);
  const reopened = new AudioDocumentStore(root);
  view = reopened.undo(id, 3); assert.equal(view.document.clips.length, 2); assert.equal(view.document.revision, 4);
  view = reopened.redo(id, 4); assert.equal(view.document.clips.length, 1); assert.equal(view.document.revision, 5);
  view = reopened.undo(id, 5);
  view = reopened.edit(id, 6, [{ op: 'set-document', masterGain: 0.5 }]);
  assert.equal(view.canRedo, false);
});

test('new imports deduplicate audio and undo retains source assets until all history releases them', (t) => {
  const { store, root, id, view, clipId } = withClip(t);
  const assetId = view.document.assets[0].id;
  const path = join(root, 'assets', id, assetId);
  let current = store.importAudio(id, 1, { name: 'Again', dataUrl: encoded(wave({ seconds: 2 })), start: 3 });
  assert.equal(current.document.assets.length, 1); assert.equal(readdirSync(join(root, 'assets', id)).length, 1);
  current = store.edit(id, 2, [{ op: 'remove-clip', clipId }, { op: 'remove-clip', clipId: current.document.clips[1].id },
    { op: 'remove-asset', assetId }]);
  assert.equal(existsSync(path), true);
  for (let i = 0; i < 51; i++) { current = store.edit(id, current.document.revision, [{ op: 'set-document', title: `Revision ${i}` }]); }
  assert.equal(existsSync(path), false);
});

test('portable projects preserve audio bytes and edits while assigning a new session and fresh history', (t) => {
  const { store, id, clipId } = withClip(t);
  const view = store.edit(id, 1, [{ op: 'set-document', tempo: 93, timeSignature: { numerator: 7, denominator: 8 } },
    { op: 'update-clip', clipId, patch: { offset: 0.1, duration: 1.7, fadeIn: 0.05 } }]);
  const portable = store.exportDocument(id);
  const imported = store.importDocument(portable);
  assert.notEqual(imported.document.id, id); assert.equal(imported.document.revision, 0);
  assert.equal(imported.canUndo, false); assert.deepEqual(imported.document.tracks, view.document.tracks);
  assert.deepEqual(imported.document.clips, view.document.clips); assert.deepEqual(imported.document.assets, view.document.assets);
  assert.equal(store.readAsset(imported.document.id, imported.document.assets[0].id), store.readAsset(id, view.document.assets[0].id));
});

test('portable import refuses corrupt samples, wrong hashes, external paths and false duration metadata before writing', (t) => {
  const { store, root, id } = withClip(t);
  const original = JSON.parse(store.exportDocument(id));
  const before = readdirSync(join(root, 'documents')).length;
  for (const mutation of [
    (value: typeof original) => { value.document.assets[0].frames += 1; },
    (value: typeof original) => { value.assets[value.document.assets[0].id] = 'https://example.invalid/track.wav'; },
    (value: typeof original) => { value.assets[value.document.assets[0].id] = encoded(wave()); },
    (value: typeof original) => { value.assets['../../outside'] = encoded(); },
  ]) {
    const data = structuredClone(original); mutation(data);
    assert.throws(() => store.importDocument(JSON.stringify(data)));
    assert.equal(readdirSync(join(root, 'documents')).length, before);
  }
});

test('owned paths and asset membership reject traversal and symlinks, and a damaged asset cannot be read', (t) => {
  const { store, root, id, view } = withClip(t);
  const assetId = view.document.assets[0].id;
  const path = join(root, 'assets', id, assetId);
  assert.throws(() => store.read('../escape'), /Invalid audio/);
  assert.throws(() => store.readAsset(id, `asset-${'0'.repeat(64)}.wav`), /does not belong/);
  const other = join(root, 'outside.wav'); writeFileSync(other, wave());
  rmSync(path); symlinkSync(other, path);
  assert.throws(() => store.readAsset(id, assetId), /unreadable/);
  rmSync(path); writeFileSync(path, wave());
  assert.throws(() => store.readAsset(id, assetId), /damaged/);
  assert.equal(lstatSync(join(root, 'documents', `${id}.json`)).mode & 0o777, 0o600);
});

test('session allocation and timeline bounds are enforced before storage', () => {
  const document = emptyAudioDocument('audio-test');
  assert.throws(() => validateAudioDocument({ ...document, tracks: Array.from({ length: 33 }, (_, i) => newAudioTrack(`t-${i}`)) }), /limit/);
  assert.throws(() => applyAudioEdits(document, [{ op: 'update-track', trackId: 'track-1', patch: { id: 'renamed' } } as unknown as AudioEdit]), /unsupported field/);
  assert.throws(() => applyAudioEdits(document, [{ op: 'set-document', timeSignature: { numerator: 4, denominator: 3 } }]), /denominator/);
  assert.equal(document.revision, 0);
});

test('an unreadable document prevents import without staging assets or modifying its target', (t) => {
  const { store, root } = fixture(t);
  const document = store.create({});
  const path = join(root, 'documents', `${document.document.id}.json`);
  const original = readFileSync(path);
  // An externally replaced session is not followed or silently overwritten.
  rmSync(path);
  const blocked = `${path}.blocked`;
  writeFileSync(blocked, original);
  symlinkSync(blocked, path);
  assert.throws(() => store.importAudio(document.document.id, 0, { name: 'Tone', dataUrl: encoded() }), /unreadable/);
  assert.equal(readdirSync(join(root, 'assets', document.document.id)).length, 0);
  assert.equal(readFileSync(blocked).compare(original), 0);
});

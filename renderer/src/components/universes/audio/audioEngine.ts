import type { AudioClip, AudioDocument } from '../../../../../src/api/audioEditor';

export type DecodedAudio = ReadonlyMap<string, AudioBuffer>;
export const MAX_MIX_SECONDS = 600;
export const MIX_SAMPLE_RATE = 48000;

export function arrangementEnd(document: AudioDocument): number {
  return document.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
}

export function clipEnvelope(clip: AudioClip, local: number): number {
  if (local < 0 || local > clip.duration) { return 0; }
  const entrance = clip.fadeIn > 0 ? Math.min(1, local / clip.fadeIn) : 1;
  const exit = clip.fadeOut > 0 ? Math.min(1, (clip.duration - local) / clip.fadeOut) : 1;
  return clip.gain * Math.max(0, Math.min(entrance, exit));
}

/** Playback and offline mixdown share this graph so the exported mix matches the arrangement. */
export function scheduleArrangement(context: BaseAudioContext, document: AudioDocument, assets: DecodedAudio,
  destination: AudioNode, from: number, to: number, when: number): () => void {
  const nodes: AudioNode[] = [];
  const sources: AudioBufferSourceNode[] = [];
  const solo = document.tracks.some((track) => track.solo);
  const audible = document.tracks.filter((track) => !track.mute && (!solo || track.solo));
  for (const clip of document.clips) {
    if (audible.some((track) => track.id === clip.trackId) && clip.start < to && clip.start + clip.duration > from && !assets.has(clip.assetId)) {
      throw new Error(`The audio for “${clip.name}” has not loaded.`);
    }
  }
  const master = context.createGain();
  master.gain.value = document.masterGain;
  master.connect(destination); nodes.push(master);
  for (const track of audible) {
    const volume = context.createGain(); volume.gain.value = track.gain;
    const pan = context.createStereoPanner(); pan.pan.value = track.pan;
    volume.connect(pan); pan.connect(master); nodes.push(volume, pan);
    for (const clip of document.clips) {
      if (clip.trackId !== track.id) { continue; }
      const start = Math.max(from, clip.start);
      const end = Math.min(to, clip.start + clip.duration);
      if (end <= start) { continue; }
      const buffer = assets.get(clip.assetId);
      if (!buffer) { throw new Error(`The audio for “${clip.name}” has not loaded.`); }
      const source = context.createBufferSource(); source.buffer = buffer;
      const gain = context.createGain();
      const localStart = start - clip.start;
      const scheduledStart = when + start - from;
      gain.gain.setValueAtTime(clipEnvelope(clip, localStart), scheduledStart);
      const boundaries = [clip.fadeIn, clip.duration - clip.fadeOut, end - clip.start]
        .filter((value) => value > localStart && value <= end - clip.start).sort((a, b) => a - b);
      for (const point of boundaries) {
        gain.gain.linearRampToValueAtTime(clipEnvelope(clip, point), when + clip.start + point - from);
      }
      source.connect(gain); gain.connect(volume); nodes.push(gain); sources.push(source);
      source.start(scheduledStart, clip.offset + localStart, end - start);
    }
  }
  return () => {
    for (const source of sources) { try { source.stop(); } catch { /* A naturally ended source is already stopped. */ } source.disconnect(); }
    for (const node of nodes) { node.disconnect(); }
  };
}

export async function renderAudioMix(document: AudioDocument, assets: DecodedAudio): Promise<AudioBuffer> {
  const duration = arrangementEnd(document);
  if (duration <= 0) { throw new Error('Add a clip before exporting a mix.'); }
  if (duration > MAX_MIX_SECONDS) { throw new Error('Mix export is limited to ten minutes in this version.'); }
  const context = new OfflineAudioContext(2, Math.ceil(duration * MIX_SAMPLE_RATE), MIX_SAMPLE_RATE);
  const disconnect = scheduleArrangement(context, document, assets, context.destination, 0, duration, 0);
  try { return await context.startRendering(); } finally { disconnect(); }
}

/** Stereo PCM16, with clipping reported to the caller rather than an invisible normalization. */
export function encodeMixWav(buffer: AudioBuffer): { dataUrl: string; clippedSamples: number; peak: number } {
  const channels = Math.min(2, buffer.numberOfChannels);
  const samples = buffer.length;
  const bytes = new Uint8Array(44 + samples * channels * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => { for (let index = 0; index < value.length; index++) { bytes[offset + index] = value.charCodeAt(index); } };
  text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, bytes.length - 44, true);
  const planes = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
  let clippedSamples = 0;
  let peak = 0;
  for (let frame = 0; frame < samples; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = planes[channel][frame];
      if (!Number.isFinite(sample)) { throw new Error('The mix contains a non-finite sample.'); }
      peak = Math.max(peak, Math.abs(sample));
      if (Math.abs(sample) > 1) { clippedSamples++; }
      const limited = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + (frame * channels + channel) * 2, Math.round(limited * (limited < 0 ? 32768 : 32767)), true);
    }
  }
  const chunks: string[] = [];
  for (let start = 0; start < bytes.length; start += 0x8000) { chunks.push(String.fromCharCode(...bytes.subarray(start, start + 0x8000))); }
  return { dataUrl: `data:audio/wav;base64,${btoa(chunks.join(''))}`, clippedSamples, peak };
}

export function audioTime(seconds: number): string {
  const value = Math.max(0, seconds);
  const minutes = Math.floor(value / 60);
  return `${minutes}:${(value % 60).toFixed(2).padStart(5, '0')}`;
}

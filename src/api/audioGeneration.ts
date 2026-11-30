export const AUDIO_GENERATION_KINDS = ['music', 'effects', 'speech'] as const;
export type AudioGenerationKind = typeof AUDIO_GENERATION_KINDS[number];
export const AUDIO_GENERATION_LABELS: Record<AudioGenerationKind, string> = {
  music: 'Music', effects: 'Sound effects', speech: 'Speech',
};
export interface AudioGenerationProfile {
  kind: AudioGenerationKind;
  sourceId: string;
  model: string;
  seconds: number;
  steps: number;
  voice: string;
}
export interface AudioGenerationRequest {
  documentId: string;
  kind: AudioGenerationKind;
  trackId: string;
  start: number;
  prompt: string;
  seed?: number;
  bpm?: number;
  lyrics?: string;
}
export interface AudioGenerationJob {
  id: string;
  request: AudioGenerationRequest;
  profile: AudioGenerationProfile;
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  progress: number;
  error?: string;
  clipId?: string;
  seed?: number;
  seconds?: number;
  createdAt: string;
}
export interface AudioGenerationState {
  profiles: Record<AudioGenerationKind, AudioGenerationProfile>;
  jobs: AudioGenerationJob[];
}
export interface AudioGenerationAPI {
  state(): Promise<AudioGenerationState>;
  configure(profile: AudioGenerationProfile): Promise<AudioGenerationState>;
  start(request: AudioGenerationRequest): Promise<AudioGenerationState>;
  cancel(id: string): Promise<AudioGenerationState>;
  onChanged(callback: (state: AudioGenerationState) => void): () => void;
}
export function defaultAudioProfiles(): AudioGenerationState['profiles'] {
  return {
    music: { kind: 'music', sourceId: '', model: 'ACE-Step/acestep-v15-xl-turbo-diffusers', seconds: 30, steps: 8, voice: '' },
    effects: { kind: 'effects', sourceId: '', model: 'OpenMOSS-Team/MOSS-SoundEffect-v2.0', seconds: 10, steps: 100, voice: '' },
    speech: { kind: 'speech', sourceId: '', model: 'hexgrad/Kokoro-82M', seconds: 10, steps: 1, voice: 'af_heart' },
  };
}
export function validateAudioProfile(value: unknown): AudioGenerationProfile {
  const raw = value as Partial<AudioGenerationProfile> | null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !AUDIO_GENERATION_KINDS.includes(raw.kind!) || typeof raw.sourceId !== 'string' || raw.sourceId.length > 200
    || typeof raw.model !== 'string' || !raw.model.trim() || raw.model.length > 200
    || typeof raw.voice !== 'string' || raw.voice.length > 100) { throw new Error('Choose an audio capability, connection, and model.'); }
  if (typeof raw.seconds !== 'number' || !Number.isFinite(raw.seconds) || raw.seconds < 1 || raw.seconds > 300) {
    throw new Error('Generated audio length must be from 1 to 300 seconds.');
  }
  if (!Number.isInteger(raw.steps) || raw.steps! < 1 || raw.steps! > 100) { throw new Error('Sampling steps must be from 1 to 100.'); }
  if (raw.kind === 'music' && (raw.seconds < 10 || raw.seconds > 120 || raw.steps! > 20)) {
    throw new Error('Music generation supports 10–120 seconds and 1–20 sampling steps.');
  }
  if (raw.kind === 'effects' && raw.seconds > 30) { throw new Error('Sound effect generation supports 1–30 seconds.'); }
  return { kind: raw.kind!, sourceId: raw.sourceId, model: raw.model.trim(), seconds: raw.seconds, steps: raw.steps!, voice: raw.voice.trim() };
}
export function validateAudioGenerationRequest(value: unknown): AudioGenerationRequest {
  const raw = value as Partial<AudioGenerationRequest> | null;
  const id = (text: unknown) => typeof text === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !id(raw.documentId) || !id(raw.trackId) || !AUDIO_GENERATION_KINDS.includes(raw.kind!)) {
    throw new Error('Choose a session, destination track, and audio generation capability.');
  }
  if (typeof raw.prompt !== 'string' || !raw.prompt.trim() || raw.prompt.length > 4000) { throw new Error('Enter a prompt or script of 1–4,000 characters.'); }
  if (typeof raw.start !== 'number' || !Number.isFinite(raw.start) || raw.start < 0 || raw.start >= 7200) { throw new Error('Insertion time must be within the session.'); }
  if (raw.seed !== undefined && (!Number.isInteger(raw.seed) || raw.seed < 0 || raw.seed > 0xffffffff)) { throw new Error('Seed must be an unsigned 32-bit integer.'); }
  if (raw.bpm !== undefined && (!Number.isFinite(raw.bpm) || raw.bpm < 30 || raw.bpm > 300)) { throw new Error('Generation tempo must be from 30 to 300 BPM.'); }
  if (raw.lyrics !== undefined && (typeof raw.lyrics !== 'string' || raw.lyrics.length > 4096)) { throw new Error('Lyrics must be text of at most 4,096 characters.'); }
  if (raw.kind !== 'music' && (raw.lyrics !== undefined || raw.bpm !== undefined)) { throw new Error('Lyrics and tempo are only supported for music generation.'); }
  if (raw.kind === 'speech' && raw.seed !== undefined) { throw new Error('Speech generation does not support a seed.'); }
  return { documentId: raw.documentId!, trackId: raw.trackId!, kind: raw.kind!, start: raw.start,
    prompt: raw.prompt.trim(), ...(raw.seed === undefined ? {} : { seed: raw.seed }),
    ...(raw.bpm === undefined ? {} : { bpm: raw.bpm }), ...(raw.lyrics === undefined ? {} : { lyrics: raw.lyrics }) };
}

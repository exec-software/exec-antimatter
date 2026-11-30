export const Z_IMAGE_MODEL = 'Tongyi-MAI/Z-Image-Turbo';
export interface ImageGenerationProfile {
  sourceId: string;
  adapter: 'beholdd' | 'openai';
  model: string;
  width: number;
  height: number;
  steps: number;
}
export interface ImageGenerationRequest { documentId: string; prompt: string; seed?: number }
export interface ImageGenerationJob {
  id: string;
  documentId: string;
  prompt: string;
  profile: ImageGenerationProfile;
  seed?: number;
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  progress: number;
  error?: string;
  layerId?: string;
  createdAt: string;
}
export interface ImageGenerationState { profile: ImageGenerationProfile; jobs: ImageGenerationJob[] }
export interface ImageGenerationAPI {
  state(): Promise<ImageGenerationState>;
  configure(profile: ImageGenerationProfile): Promise<ImageGenerationState>;
  start(request: ImageGenerationRequest): Promise<ImageGenerationState>;
  cancel(id: string): Promise<ImageGenerationState>;
  onChanged(callback: (state: ImageGenerationState) => void): () => void;
}
export function defaultImageProfile(): ImageGenerationProfile {
  return { sourceId: '', adapter: 'beholdd', model: Z_IMAGE_MODEL, width: 1024, height: 1024, steps: 9 };
}
export function validateImageProfile(value: unknown): ImageGenerationProfile {
  const raw = value as Partial<ImageGenerationProfile> | null;
  if (!raw || typeof raw.sourceId !== 'string' || raw.sourceId.length > 200
    || (raw.adapter !== 'beholdd' && raw.adapter !== 'openai') || typeof raw.model !== 'string'
    || !raw.model.trim() || raw.model.length > 200) { throw new Error('Choose an image connection and model.'); }
  for (const size of [raw.width, raw.height]) {
    if (!Number.isInteger(size) || size! < 256 || size! > 1536 || size! % 16 !== 0) {
      throw new Error('Image dimensions must be multiples of 16 from 256 to 1536.');
    }
  }
  if (!Number.isInteger(raw.steps) || raw.steps! < 1 || raw.steps! > 50) { throw new Error('Sampling steps must be from 1 to 50.'); }
  if (raw.adapter === 'beholdd' && (raw.steps! < 2 || raw.steps! > 20)) {
    throw new Error('Beholdd image sampling steps must be from 2 to 20.');
  }
  return { sourceId: raw.sourceId, adapter: raw.adapter, model: raw.model.trim(), width: raw.width!, height: raw.height!, steps: raw.steps! };
}

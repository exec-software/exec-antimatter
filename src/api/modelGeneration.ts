import type { MeshFormat, TextureSlot } from './modelStudio';

/**
 * Generation jobs for the 3D studio.
 *
 * Two kinds, because they are genuinely different operations with different inputs and different
 * failure modes, and collapsing them into one "generate" with a mode flag would mean a request
 * that is half-ignored depending on which branch it took:
 *
 * - **geometry** takes concept art, or a prompt, and produces a mesh with PBR maps.
 * - **texture** takes a mesh that already exists and produces maps for it. This is the pass you
 *   run on something you modelled yourself, and the one you re-run when the first bake's
 *   base colour was wrong but the geometry was right.
 *
 * A job is submitted and returns immediately. Nothing here streams: a 1024³ bake is a minute on
 * an H100 and rather longer on anything else, which is a progress bar, not a response.
 */

export const GEOMETRY_MODEL = 'microsoft/TRELLIS.2-4B';
export const TEXTURE_MODEL = 'tencent/Hunyuan3D-2.1';

export type ModelJobKind = 'geometry' | 'texture';

/** Bake resolution. The sparse grid these models work on is cubic, so one number says it. */
export const GEOMETRY_RESOLUTIONS = [512, 1024, 1536] as const;
export type GeometryResolution = (typeof GEOMETRY_RESOLUTIONS)[number];

export const TEXTURE_RESOLUTIONS = [1024, 2048, 4096] as const;
export type TextureResolution = (typeof TEXTURE_RESOLUTIONS)[number];

export interface ModelGenerationProfile {
  /** Bake resolution for geometry jobs. */
  resolution: GeometryResolution;
  /** Map resolution for texture jobs. */
  textureResolution: TextureResolution;
  /** Target triangle budget; the sidecar decimates to it. 0 leaves the raw bake alone. */
  triangleBudget: number;
  /** Which PBR channels the texture pass should produce. */
  slots: TextureSlot[];
  /** Output geometry format. GLB keeps materials and maps in one file. */
  format: MeshFormat;
}

export const defaultModelProfile = (): ModelGenerationProfile => ({
  resolution: 1024,
  textureResolution: 2048,
  // 20k is a prop budget, not a hero budget, and a raw TRELLIS bake is an order of magnitude
  // above it. Decimating by default is what makes the output usable in a game rather than a
  // turntable, and it is one field to change when the asset deserves more.
  triangleBudget: 20_000,
  slots: ['baseColor', 'normal', 'roughness', 'metallic'],
  format: 'glb',
});

export function validateModelProfile(value: unknown): ModelGenerationProfile {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ModelGenerationProfile>;
  if (!(GEOMETRY_RESOLUTIONS as readonly number[]).includes(source.resolution as number)) {
    throw new Error(`Bake resolution must be one of ${GEOMETRY_RESOLUTIONS.join(', ')}.`);
  }
  if (!(TEXTURE_RESOLUTIONS as readonly number[]).includes(source.textureResolution as number)) {
    throw new Error(`Texture resolution must be one of ${TEXTURE_RESOLUTIONS.join(', ')}.`);
  }
  if (!Number.isInteger(source.triangleBudget) || source.triangleBudget! < 0 || source.triangleBudget! > 2_000_000) {
    throw new Error('The triangle budget must be a whole number from 0 to 2,000,000. Use 0 to keep the raw bake.');
  }
  if (!Array.isArray(source.slots) || !source.slots.length || source.slots.length > 8) {
    throw new Error('Choose between one and eight texture channels.');
  }
  if (source.format !== 'glb' && source.format !== 'obj' && source.format !== 'gltf') {
    throw new Error('Generated geometry must be glb, gltf or obj.');
  }
  return {
    resolution: source.resolution as GeometryResolution,
    textureResolution: source.textureResolution as TextureResolution,
    triangleBudget: source.triangleBudget!,
    slots: source.slots as TextureSlot[],
    format: source.format,
  };
}

export interface GeometryRequest {
  kind: 'geometry';
  documentId: string;
  /** What to make. Required even with concept art: it is what disambiguates the view. */
  prompt: string;
  /** PNG or JPEG data URL of the concept art to condition on, when there is any. */
  conceptDataUrl?: string;
  seed?: number;
  name?: string;
}

export interface TextureRequest {
  kind: 'texture';
  documentId: string;
  /** The mesh to texture; it must already be in the document. */
  meshId: string;
  prompt: string;
  conceptDataUrl?: string;
  seed?: number;
}

export type ModelGenerationRequest = GeometryRequest | TextureRequest;

export interface ModelGenerationJob {
  id: string;
  kind: ModelJobKind;
  documentId: string;
  /** For a texture job: what it is texturing. */
  meshId: string | null;
  prompt: string;
  profile: ModelGenerationProfile;
  seed: number | null;
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  /** A short line naming what it is doing: "sampling", "meshing", "baking maps". */
  phase: string;
  progress: number;
  error: string | null;
  /** What it produced, once it did. */
  producedMeshId: string | null;
  producedTextureIds: string[];
  createdAt: string;
  finishedAt: string | null;
}

export interface ModelGenerationState {
  profile: ModelGenerationProfile;
  jobs: ModelGenerationJob[];
  /** Why a job cannot be submitted right now, from the stack's point of view. */
  blocked: string | null;
}

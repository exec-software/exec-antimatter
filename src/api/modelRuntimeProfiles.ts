export const MODEL_RUNTIME_PROFILE_LIMITS = {
  minContextTokens: 512,
  maxContextTokens: 2_097_152,
  maxParallel: 16,
  /**
   * `contextTokens x parallel`, which is what llama.cpp is actually asked for at load.
   *
   * Raised from 2,097,152 on 2026-12-04. That number quietly assumed a window and a slot count
   * could not both be large, which stopped being true: Qwen4-35B-A3B keeps a growing KV cache on
   * only 10 of its 41 layers, so four slots at its native 1,048,576 window fit in 89 GiB and ran
   * on this box — a configuration the old cap refused as impossible while the engine was serving
   * it. The cap's job is to reject a typo, not to predict a machine it cannot measure; an
   * allocation that does not fit fails at load with the engine's own error, which is where that
   * belongs.
   */
  maxTotalContextTokens: 8_388_608,
} as const;

export interface RuntimeProfileSettings {
  /** Context available to each parallel slot. Total configured context is this × parallel. */
  contextTokens: number;
  parallel: number;
  /**
   * Which weights file to serve, when this profile chooses one. Absent means "whatever the
   * service's own command says", which is every profile saved before quantization switching
   * existed. Present re-points `-m`, so one model entry can carry several quantizations instead
   * of needing a card, a source and a port each.
   */
  modelPath?: string;
}

/** One quantization of a model found on disk, offered as a choice on the card. */
export interface QuantVariant {
  /** Label as the file name carries it, e.g. `Q4_K`, `UD-Q2_K_XL`, `BF16`. */
  quant: string;
  /** Absolute path passed as `-m` — shard 1 of a split set. */
  path: string;
  /** Total bytes of every shard, which is what the carveout actually pays. */
  bytes: number;
  /** Declared shard count; 1 for an unsplit file. */
  shards: number;
}

export interface ModelRuntimeProfile extends RuntimeProfileSettings {
  id: string;
  name: string;
  /** The exact original configuration; immutable and restored through its saved service baseline. */
  baseline: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ModelRuntimeProfileState {
  sourceId: string;
  modelId: string;
  supported: boolean;
  /** Inspection failed; only an explicit, independently validated baseline restore is offered. */
  recoveryOnly?: boolean;
  reason?: string;
  captured: boolean;
  busy: boolean;
  applying: boolean;
  profiles: ModelRuntimeProfile[];
  activeProfileId: string | null;
  /** Latest settings verified against the serving engine, or null when not yet verified. */
  actual: RuntimeProfileSettings | null;
  /**
   * Quantizations discovered beside the service's own weights file. Empty when the model's
   * directory holds only the one it is already serving, or cannot be read — a card should then
   * offer no choice rather than an empty dropdown.
   */
  quantizations: QuantVariant[];
}

export interface ModelRuntimeProfilePatch {
  name?: string;
  contextTokens?: number;
  parallel?: number;
  /** A path selects that quantization; null returns the profile to the service's own `-m`. */
  modelPath?: string | null;
}

export interface ModelRuntimeProfilesAPI {
  state(sourceId: string, modelId: string): Promise<ModelRuntimeProfileState>;
  capture(sourceId: string, modelId: string): Promise<ModelRuntimeProfileState>;
  copy(sourceId: string, modelId: string, profileId: string): Promise<ModelRuntimeProfileState>;
  update(sourceId: string, modelId: string, profileId: string, patch: ModelRuntimeProfilePatch): Promise<ModelRuntimeProfileState>;
  remove(sourceId: string, modelId: string, profileId: string): Promise<ModelRuntimeProfileState>;
  apply(sourceId: string, modelId: string, profileId: string): Promise<ModelRuntimeProfileState>;
  onChanged(listener: (event: { sourceId: string; modelId: string }) => void): () => void;
}

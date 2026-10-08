export const MODEL_RUNTIME_PROFILE_LIMITS = {
  minContextTokens: 512,
  maxContextTokens: 2_097_152,
  maxParallel: 16,
  maxTotalContextTokens: 2_097_152,
} as const;

export interface RuntimeProfileSettings {
  /** Context available to each parallel slot. Total configured context is this × parallel. */
  contextTokens: number;
  parallel: number;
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
}

export interface ModelRuntimeProfilePatch {
  name?: string;
  contextTokens?: number;
  parallel?: number;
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

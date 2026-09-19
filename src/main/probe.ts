import type { Model } from '../api/types';

export interface ProbedModel extends Model {
  /** beholdd reports whether a model is currently resident; other servers omit it. */
  loaded?: boolean;
  /**
   * Whether this model can be shown a picture.
   *
   * llama.cpp says so in two places and neither is guaranteed: `capabilities` on the model entry
   * lists "vision" once a projector is loaded, and `/props` reports `modalities.vision`. Undefined
   * means the server did not say, which is not the same as "no" — beholdd v1 proxies the model
   * list from llama-server but serves neither field itself.
   */
  vision?: boolean;
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  models: ProbedModel[];
  error?: string;
}

/**
 * The durable part of a model observation.
 *
 * `loaded` is a point-in-time server status and must not become source configuration. Context and
 * capability metadata are different: later routing decisions need exactly what the server said,
 * including an explicit `vision: false` (which is stronger than not saying).
 */
export function persistedModel(model: ProbedModel, previous?: Model): Model {
  const contextWindow = model.contextWindow ?? previous?.contextWindow;
  const vision = model.vision ?? previous?.vision;
  return {
    id: model.id,
    name: previous?.name ?? model.name,
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(vision !== undefined ? { vision } : {}),
  };
}

/**
 * Add models newly observed on a source and refresh durable metadata on IDs already configured.
 * Models absent from the observation remain untouched: launch-time adoption is deliberately
 * additive so a starting or curated server cannot empty the user's picker.
 */
export function mergeProbedModels(configured: Model[], observed: ProbedModel[]): Model[] {
  const byId = new Map(observed.map((model) => [model.id, model]));
  const known = new Set(configured.map((model) => model.id));
  let changed = false;
  const models = configured.map((model) => {
    const probe = byId.get(model.id);
    if (!probe) return model;
    const merged = persistedModel(probe, model);
    if (
      merged.name === model.name &&
      merged.contextWindow === model.contextWindow &&
      merged.vision === model.vision
    ) {
      return model;
    }
    changed = true;
    return merged;
  });

  for (const model of observed) {
    if (known.has(model.id)) continue;
    known.add(model.id);
    models.push(persistedModel(model));
    changed = true;
  }
  return changed ? models : configured;
}

const withoutTrailingSlashes = (value: string) => value.replace(/\/+$/, '');

/**
 * Fields servers use to report a model's context window. There is no standard one: beholdd v1
 * says `ctx_size`, llama.cpp `n_ctx`, vLLM `max_model_len`, and several others `context_length`.
 * Whatever comes back is the only authority on what that server will actually accept, so it
 * beats every guess Antimatter could make from the model's name.
 */
const CONTEXT_FIELDS = ['ctx_size', 'context_length', 'max_context_length', 'max_model_len', 'n_ctx', 'context_window'];

/** `capabilities: ["completion", "vision"]` on a llama.cpp model entry, when it says at all. */
function reportedVision(entry: Record<string, unknown>): boolean | undefined {
  const capabilities = entry.capabilities;
  if (!Array.isArray(capabilities)) return undefined;
  return capabilities.some((capability) => typeof capability === 'string' && capability.toLowerCase() === 'vision');
}

function reportedContext(entry: Record<string, unknown>): number | undefined {
  for (const field of CONTEXT_FIELDS) {
    const value = entry[field];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value);
    // Some servers answer with the number as a string.
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number.parseInt(value, 10);
  }
  return undefined;
}

/**
 * Asks a source what it is serving. beholdd, llama.cpp, Ollama and OpenAI all answer
 * `GET {baseUrl}/models`, so one probe covers every supported kind.
 */
export async function probeSource(baseUrl: string, apiKey?: string, timeoutMs = 6000): Promise<ProbeResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${withoutTrailingSlashes(baseUrl)}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;

    if (!response.ok) {
      return { ok: false, latencyMs, models: [], error: `${response.status} ${response.statusText}` };
    }

    const body = (await response.json()) as { data?: Record<string, unknown>[] };
    const models = (body.data ?? [])
      .map((entry) => ({
        id: String(entry.id ?? ''),
        loaded: typeof entry.loaded === 'boolean' ? entry.loaded : undefined,
        contextWindow: reportedContext(entry),
        vision: reportedVision(entry),
      }))
      .filter((entry) => entry.id)
      .map((entry) => ({
        id: entry.id,
        name: entry.id,
        loaded: entry.loaded,
        contextWindow: entry.contextWindow,
        vision: entry.vision,
      }));

    return { ok: true, latencyMs, models };
  } catch (error) {
    const message = (error as Error).name === 'AbortError' ? `no answer within ${timeoutMs} ms` : (error as Error).message;
    return { ok: false, latencyMs: Date.now() - started, models: [], error: message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether the model a source has loaded can be shown a picture, asked of the server itself.
 *
 * llama.cpp answers `GET /props` with `modalities.vision`, which is the only honest answer to
 * "can this see" — it is true exactly when a projector was loaded, so it follows the running
 * process rather than a guess from the model's name. The endpoint sits at the server root, not
 * under /v1, and a source that does not serve it (beholdd, Ollama, OpenAI) reports undefined
 * rather than false: not knowing is not the same as knowing it cannot.
 */
export async function probeVision(baseUrl: string, apiKey?: string, timeoutMs = 4000): Promise<boolean | undefined> {
  const root = withoutTrailingSlashes(baseUrl).replace(/\/v\d+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${root}/props`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: controller.signal,
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { modalities?: { vision?: unknown } };
    const vision = body?.modalities?.vision;
    return typeof vision === 'boolean' ? vision : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

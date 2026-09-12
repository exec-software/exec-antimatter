import type { Model } from '../api/types';

export interface ProbedModel extends Model {
  /** beholdd reports whether a model is currently resident; other servers omit it. */
  loaded?: boolean;
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  models: ProbedModel[];
  error?: string;
}

const withoutTrailingSlashes = (value: string) => value.replace(/\/+$/, '');

/**
 * Fields servers use to report a model's context window. There is no standard one: beholdd v1
 * says `ctx_size`, llama.cpp `n_ctx`, vLLM `max_model_len`, and several others `context_length`.
 * Whatever comes back is the only authority on what that server will actually accept, so it
 * beats every guess Antimatter could make from the model's name.
 */
const CONTEXT_FIELDS = ['ctx_size', 'context_length', 'max_context_length', 'max_model_len', 'n_ctx', 'context_window'];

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
      }))
      .filter((entry) => entry.id)
      .map((entry) => ({ id: entry.id, name: entry.id, loaded: entry.loaded, contextWindow: entry.contextWindow }));

    return { ok: true, latencyMs, models };
  } catch (error) {
    const message = (error as Error).name === 'AbortError' ? `no answer within ${timeoutMs} ms` : (error as Error).message;
    return { ok: false, latencyMs: Date.now() - started, models: [], error: message };
  } finally {
    clearTimeout(timer);
  }
}

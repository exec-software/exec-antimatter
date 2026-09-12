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

    const body = (await response.json()) as { data?: { id?: unknown; loaded?: unknown }[] };
    const models = (body.data ?? [])
      .map((entry) => ({
        id: String(entry.id ?? ''),
        loaded: typeof entry.loaded === 'boolean' ? entry.loaded : undefined,
      }))
      .filter((entry) => entry.id)
      .map((entry) => ({ id: entry.id, name: entry.id, loaded: entry.loaded }));

    return { ok: true, latencyMs, models };
  } catch (error) {
    const message = (error as Error).name === 'AbortError' ? `no answer within ${timeoutMs} ms` : (error as Error).message;
    return { ok: false, latencyMs: Date.now() - started, models: [], error: message };
  } finally {
    clearTimeout(timer);
  }
}

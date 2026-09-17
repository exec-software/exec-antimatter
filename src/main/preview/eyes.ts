import type { ProviderConfig } from '../../api/types';
import { probeVision } from '../probe';
import type { VisionSource } from './vision';

/**
 * Which of the configured sources can be shown a picture.
 *
 * Asked of the servers rather than guessed from model names, because the name is not the fact.
 * `qwen3.6-35b-a3b` can see only when llama-server was started with a projector beside it; the
 * same checkpoint served without one is a text model with a promising name, and a model list
 * cannot tell the two apart. `/props` reports `modalities.vision`, which is true exactly when a
 * projector is loaded, so it tracks the running process.
 *
 * Whichever source answers first wins, in the order they are configured. That is deterministic
 * and it is the order the user put them in, which is as close to a preference as we have without
 * inventing a setting nobody has asked for.
 */

/**
 * How long a "yes it can see" or "no it cannot" is trusted.
 *
 * Short, deliberately. A projector is loaded by restarting a server, which happens while
 * Antimatter is open — this is a laptop, not a fleet — and a model told once that nothing could
 * see would carry on believing it for the rest of the session. A minute is long enough that a
 * loop of looks does not re-probe on each one.
 */
const TRUST_MS = 60_000;

interface Known {
  at: number;
  source: VisionSource | null;
}

let cached: Known | null = null;

/** Discards what was learned, for a test or for a source the user has just changed. */
export const forget = (): void => {
  cached = null;
};

/**
 * The model on a source that can take an image.
 *
 * A source's own model list is asked first: llama.cpp puts "vision" in a model's `capabilities`
 * once a projector is loaded, and that names the model as well as answering the question. `/props`
 * is the fallback, and it describes the one model that server has loaded — which for a
 * single-model llama-server is the only one it could mean.
 */
async function eyesOn(config: ProviderConfig): Promise<VisionSource | null> {
  const listed = config.models.find((model) => model.vision === true);
  if (listed) {
    return { baseUrl: config.baseUrl, apiKey: config.apiKey, model: listed.id };
  }

  const vision = await probeVision(config.baseUrl, config.apiKey);
  if (!vision) return null;
  const model = config.models[0]?.id;
  if (!model) return null;
  return { baseUrl: config.baseUrl, apiKey: config.apiKey, model };
}

export async function resolve(configs: ProviderConfig[]): Promise<VisionSource | null> {
  if (cached && Date.now() - cached.at < TRUST_MS) return cached.source;

  for (const config of configs) {
    try {
      const source = await eyesOn(config);
      if (source) {
        cached = { at: Date.now(), source };
        return source;
      }
    } catch (error) {
      // One unreachable source must not hide a working one further down the list.
      console.error(`[preview] could not ask ${config.name} whether it can see:`, error);
    }
  }

  cached = { at: Date.now(), source: null };
  return null;
}

export const INFERENCE_PLAYGROUND_WINDOW_ID = 'inference-playground';
export const INFERENCE_PLAYGROUND_RUN = 'inference-playground:run';
export const INFERENCE_PLAYGROUND_STOP = 'inference-playground:stop';
export const MAX_PLAYGROUND_PROMPT_BYTES = 128 * 1024;
export const MAX_PLAYGROUND_OUTPUT_TOKENS = 512;

export interface InferencePlaygroundRequest {
  providerId: string;
  modelId: string;
  prompt: string;
  maxTokens: number;
}

export interface InferencePlaygroundResult {
  text: string;
  model: string;
  elapsedMs: number;
  promptTokens?: number;
  completionTokens?: number;
  finishReason?: string;
}

export interface InferencePlaygroundApi {
  run(id: string, request: InferencePlaygroundRequest): Promise<InferencePlaygroundResult>;
  stop(id: string): Promise<boolean>;
}

/** Developer experiments target explicitly configured loopback Chat Completions sources. */
export function playgroundEndpoint(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) ||
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        url.username || url.password || url.search || url.hash) return null;
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
    return url.href;
  } catch {
    return null;
  }
}

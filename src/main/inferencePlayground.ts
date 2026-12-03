import {
  MAX_PLAYGROUND_OUTPUT_TOKENS,
  MAX_PLAYGROUND_PROMPT_BYTES,
  playgroundEndpoint,
  type InferencePlaygroundRequest,
  type InferencePlaygroundResult,
} from '../api/inferencePlayground';
import {
  boundedResponseJson,
  boundedResponseText,
  MAX_PROVIDER_ERROR_BYTES,
  redactProviderSecrets,
} from '../api/providers/httpBody';
import type { ProviderConfig } from '../api/types';

const PLAYGROUND_TIMEOUT_MS = 240_000;
const MAX_REPLY_BYTES = 1024 * 1024;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

const string = (value: unknown): string | null => typeof value === 'string' ? value : null;

const tokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

function parseRequest(raw: unknown): InferencePlaygroundRequest {
  const request = record(raw);
  if (!request) throw new Error('Invalid inference playground request.');
  const { providerId, modelId, prompt, maxTokens } = request;
  if (typeof providerId !== 'string' || !providerId.length || providerId.length > 256 ||
      typeof modelId !== 'string' || !modelId.length || modelId.length > 1024) {
    throw new Error('Select a configured source and model.');
  }
  if (typeof prompt !== 'string' || !prompt.length || Buffer.byteLength(prompt, 'utf8') > MAX_PLAYGROUND_PROMPT_BYTES) {
    throw new Error(`Enter a prompt of 1 to ${MAX_PLAYGROUND_PROMPT_BYTES} UTF-8 bytes.`);
  }
  if (typeof maxTokens !== 'number' || !Number.isSafeInteger(maxTokens) ||
      maxTokens < 1 || maxTokens > MAX_PLAYGROUND_OUTPUT_TOKENS) {
    throw new Error(`Output limit must be a whole number from 1 to ${MAX_PLAYGROUND_OUTPUT_TOKENS}.`);
  }
  return { providerId, modelId, prompt, maxTokens };
}

function providerError(raw: string): string {
  try {
    const value = record(JSON.parse(raw))?.error;
    return string(record(value)?.message) ?? string(value) ?? raw;
  } catch {
    return raw;
  }
}

/** Send one literal prompt directly to an already configured local endpoint. */
export async function runInferencePlayground(
  raw: unknown,
  deps: { resolveSource(id: string): ProviderConfig | undefined; fetch?: typeof fetch },
  signal?: AbortSignal,
): Promise<InferencePlaygroundResult> {
  const { providerId, modelId, prompt, maxTokens } = parseRequest(raw);
  const source = deps.resolveSource(providerId);
  if (!source?.models.some((model) => model.id === modelId)) {
    throw new Error('Select a configured source and model.');
  }
  const endpoint = playgroundEndpoint(source.baseUrl);
  if (!endpoint || (source.protocol ?? 'openai-chat') !== 'openai-chat') {
    throw new Error('The inference playground requires a loopback Chat Completions source.');
  }

  const deadline = AbortSignal.timeout(PLAYGROUND_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const safe = (value: string) => redactProviderSecrets(value, source.apiKey);
  const started = performance.now();
  try {
    requestSignal.throwIfAborted();
    const response = await (deps.fetch ?? fetch)(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: requestSignal,
      headers: {
        'Content-Type': 'application/json',
        ...(source.apiKey ? { Authorization: `Bearer ${source.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens,
        stream: false,
      }),
    });

    if (!response.ok) {
      const rawError = await boundedResponseText(response, MAX_PROVIDER_ERROR_BYTES).catch(() => '');
      const detail = providerError(rawError).trim();
      throw new Error(`Inference endpoint returned HTTP ${response.status}${detail ? ` — ${detail}` : ''}`);
    }

    const payload = record(await boundedResponseJson(response, MAX_REPLY_BYTES));
    requestSignal.throwIfAborted();
    const choice = Array.isArray(payload?.choices) ? record(payload.choices[0]) : undefined;
    const text = string(record(choice?.message)?.content);
    if (text === null) throw new Error('The inference endpoint returned no text completion.');
    const usage = record(payload?.usage);
    const finishReason = string(choice?.finish_reason);
    return {
      text: safe(text),
      model: safe(string(payload?.model) ?? modelId),
      finishReason: finishReason === null ? undefined : safe(finishReason),
      promptTokens: tokenCount(usage?.prompt_tokens) ?? undefined,
      completionTokens: tokenCount(usage?.completion_tokens) ?? undefined,
      elapsedMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    if (signal?.aborted) throw new Error('Inference playground run canceled.');
    if (deadline.aborted) throw new Error('The inference endpoint did not finish in four minutes.');
    throw new Error(safe(error instanceof Error ? error.message : String(error)).slice(0, 512));
  }
}

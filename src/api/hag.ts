import type { ChatRequest, Message, ProviderConfig } from './types';
import { conversationTokens } from './tokenEstimate';

export const HAG_SOURCE_ID = 'bundled-hag-experimental';
export const HAG_MODEL_ID = 'qwen3-0.6b-hag-16k';
/** Preview policy is deliberately smaller than the server's 16,384-position allocation. */
export const HAG_PREVIEW_MAX_EVALUATED_TOKENS = 1024;
export const HAG_PREVIEW_MAX_OUTPUT_TOKENS = 64;
export const HAG_PREVIEW_SYSTEM = 'You are a text-only experimental assistant. Answer briefly. No tools or project access are available. /no_think';

// This separately provisioned remote card must never be
// mistaken for the application-owned Qwen runtime or inherit its lifecycle.
export const LAGUNA_HAG_SOURCE_ID = 'mimic-laguna-hag-human';
export const LAGUNA_HAG_MODEL_ID = 'laguna-s-2.1-hag-test';
export const LAGUNA_HAG_BASE_URL = 'http://127.0.0.1:16769/v1';
export const LAGUNA_HAG_SYSTEM = 'Answer briefly.';
export const LAGUNA_HAG_PREVIEW_MAX_EVALUATED_TOKENS = 512;

/** The SSH forward is external. Never adopt it as a local model process. */
export function assertLagunaHagSource(source: ProviderConfig | undefined): void {
  if (!source || source.id !== LAGUNA_HAG_SOURCE_ID || source.baseUrl !== LAGUNA_HAG_BASE_URL ||
      source.kind !== 'openai-compatible' || source.protocol !== 'openai-chat' ||
      source.models.length !== 1 || source.models[0].id !== LAGUNA_HAG_MODEL_ID) {
    throw new Error('Mimic HAG requires its dedicated loopback source and Laguna test model.');
  }
}

export interface HagPreviewPolicy {
  label: string;
  model: string;
  system: string;
  positions: number;
}

/** Source identity, never a display name or model label, opts into a text preview. */
export function isHagTextPreview(sourceId: string | undefined): boolean {
  return sourceId === HAG_SOURCE_ID || sourceId === LAGUNA_HAG_SOURCE_ID;
}

export function hagPreviewPolicy(sourceId: string | undefined): HagPreviewPolicy {
  if (sourceId === LAGUNA_HAG_SOURCE_ID) {
    return { label: 'Laguna S 2.1 · Mimic', model: LAGUNA_HAG_MODEL_ID,
      system: LAGUNA_HAG_SYSTEM, positions: LAGUNA_HAG_PREVIEW_MAX_EVALUATED_TOKENS };
  }
  if (sourceId === HAG_SOURCE_ID) {
    return { label: 'Qwen3-0.6B', model: HAG_MODEL_ID,
      system: HAG_PREVIEW_SYSTEM, positions: HAG_PREVIEW_MAX_EVALUATED_TOKENS };
  }
  throw new Error('This source is not a HAG text preview.');
}

/** Inspect durable visible history before attachment/tool metadata is flattened for transport. */
export function assertHagVisibleHistory(messages: readonly unknown[], sourceId: string = HAG_SOURCE_ID): void {
  const policy = hagPreviewPolicy(sourceId);
  for (const value of messages) {
    if (!value || typeof value !== 'object') throw new Error('Experimental HAG requires plain text history.');
    const message = value as Record<string, unknown>;
    const meta = message.meta as Record<string, unknown> | undefined;
    if ((message.role === 'system' && message.content !== policy.system) ||
        message.role === 'tool' || message.toolCallId ||
        (message.toolCalls !== undefined && (!Array.isArray(message.toolCalls) || message.toolCalls.length > 0)) ||
        (message.attachments !== undefined && (!Array.isArray(message.attachments) || message.attachments.length > 0)) ||
        (meta?.tools !== undefined && (!Array.isArray(meta.tools) || meta.tools.length > 0))) {
      throw new Error('This conversation contains files, tool history, or custom instructions. Start a new short text chat for experimental HAG; your existing conversation is unchanged.');
    }
  }
}

export function assertLagunaHistory(messages: readonly unknown[]): void {
  for (const value of messages) {
    if (!value || typeof value !== 'object') continue;
    const attachments = (value as { attachments?: unknown }).attachments;
    if (Array.isArray(attachments) && attachments.length > 0) {
      throw new Error('Mimic HAG does not accept attachments. Start a new short text chat without attachments.');
    }
  }
  assertHagVisibleHistory(messages, LAGUNA_HAG_SOURCE_ID);
}

/** Byte-level admission is conservative for the pinned Qwen byte-BPE tokenizer, including framing. */
export function hagPreviewPromptBound(messages: readonly Message[], sourceId?: string): number {
  if (sourceId === LAGUNA_HAG_SOURCE_ID) return conversationTokens([...messages]);
  return 64 + messages.reduce((sum, message) => sum + new TextEncoder().encode(message.content).length + 32, 0);
}

/** Reject broad/agent callers before transport. The ordinary composer prepares this explicit preview. */
export function assertHagPreview(request: ChatRequest): void {
  if (!isHagTextPreview(request.providerId)) throw new Error('This source is not a HAG text preview.');
  const policy = hagPreviewPolicy(request.providerId);
  if (request.model !== policy.model || request.tools?.length || request.useTools !== false ||
      request.messages[0]?.role !== 'system' || request.messages[0]?.content !== policy.system ||
      request.messages.slice(1).some((message) => !['user', 'assistant'].includes(message.role) || message.toolCalls?.length || message.toolCallId) ||
      request.messages.some((message) => typeof message.content !== 'string') ||
      request.messages.some((message) => Object.keys(message).some((key) => !['id', 'role', 'content', 'userOrigin', 'toolCalls', 'toolCallId', 'name'].includes(key))) ||
      request.messages.some((message) => message.userOrigin !== undefined && !['human', 'runtime'].includes(message.userOrigin)) ||
      !Number.isSafeInteger(request.maxTokens) || request.maxTokens! < 1 || request.maxTokens! > HAG_PREVIEW_MAX_OUTPUT_TOKENS ||
      (request.temperature !== undefined && request.temperature !== 0) ||
      (request.thinkingLevel !== undefined && request.thinkingLevel !== 'off')) {
    throw new Error(`Experimental HAG supports bounded text-only chat with its ${policy.label} model. Tools, project context, and agent tasks are not enabled.`);
  }
  if (hagPreviewPromptBound(request.messages, request.providerId) + request.maxTokens! - 1 > policy.positions) {
    throw new Error('This conversation exceeds the experimental HAG text-preview budget. Start a new short chat or choose your previous model. No history was dropped.');
  }
}

export function prepareHagPreview(request: ChatRequest, conversation: readonly Message[]): ChatRequest {
  if (!isHagTextPreview(request.providerId)) throw new Error('HAG preview requires a HAG preview source.');
  const policy = hagPreviewPolicy(request.providerId);
  if (request.model !== policy.model) {
    throw new Error(request.providerId === HAG_SOURCE_ID
      ? 'The experimental HAG source serves only Qwen3 0.6B.'
      : 'The Mimic HAG source serves only Laguna S 2.1.');
  }
  // A caller-provided instruction is part of its request, not disposable project grounding.
  if (request.providerId === LAGUNA_HAG_SOURCE_ID) {
    if (request.useTools !== false || request.tools?.length) {
      throw new Error('Mimic HAG supports bounded text-only chat without tools or project access.');
    }
    assertLagunaHistory(request.messages);
    assertLagunaHistory(conversation);
  } else if (request.messages.some((message) => message.role === 'system' && message.content !== policy.system)) {
    throw new Error('Experimental HAG uses its fixed text-preview instructions. Start a normal short chat without custom system messages.');
  }
  const preview: ChatRequest = { ...request, model: policy.model, useTools: false, tools: undefined,
    messages: [{ id: 'hag-preview-system', role: 'system', content: policy.system },
      ...conversation.filter((message) => message.role !== 'system')],
    maxTokens: HAG_PREVIEW_MAX_OUTPUT_TOKENS, temperature: 0, thinkingLevel: 'off' };
  assertHagPreview(preview);
  return preview;
}

/** Explicit, reversible opt-in to the separately packaged native HAG experiment. */
export interface HagExperimentalState {
  showWelcome: boolean;
  enabled: boolean;
  available: boolean;
  unavailableReason: string | null;
  status: 'disabled' | 'downloading' | 'stopped' | 'starting' | 'ready' | 'error';
  error: string | null;
  model: { id: string; name: string; maxEvaluatedTokens: number };
  sourceId: string;
  modelDownloadBytes: number | null;
  downloadProgress: { receivedBytes: number; totalBytes: number } | null;
}

export interface HagExperimentalAPI {
  state(): Promise<HagExperimentalState>;
  enable(): Promise<HagExperimentalState>;
  disable(): Promise<HagExperimentalState>;
  dismissWelcome(): Promise<HagExperimentalState>;
  onChanged(callback: (state: HagExperimentalState) => void): () => void;
}

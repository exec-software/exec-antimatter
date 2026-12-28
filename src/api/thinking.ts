import type { ChatRequest, ProviderConfig, ThinkingLevel } from './types';

// Wire references: https://developers.openai.com/api/docs/guides/reasoning
// https://platform.claude.com/docs/en/build-with-claude/effort
// https://docs.ollama.com/api/openai-compatibility
// llama.cpp b12986 supports named Qwen4 effort via chat_template_kwargs and token budgets for older templates.
export const THINKING_LEVELS: readonly ThinkingLevel[] = ['default', 'off', 'low', 'medium', 'high', 'ultra'];
export const isThinkingLevel = (value: unknown): value is ThinkingLevel =>
  typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value);

type Source = Pick<ProviderConfig, 'kind' | 'protocol' | 'nativeBeholdd'>;
type Mechanism = 'none' | 'effort' | 'qwen4-effort' | 'llama-budget' | 'anthropic-budget' | 'anthropic-adaptive' | 'native-laguna';
export interface ThinkingSupport {
  levels: readonly ThinkingLevel[];
  mechanism: Mechanism;
  description: string;
  ultraEffort?: 'xhigh' | 'max';
}
const disabled = (description: string): ThinkingSupport => ({ levels: ['default'], mechanism: 'none', description });
const levels = (off: boolean, ultra = false): readonly ThinkingLevel[] =>
  THINKING_LEVELS.filter((level) => (level !== 'off' || off) && (level !== 'ultra' || ultra));
const budgets = { low: 1024, medium: 4096, high: 8192, ultra: 16384 };

/** Conservative capability map: a protocol alone is not evidence that a model can think. */
export function thinkingSupport(source: Source, modelId: string): ThinkingSupport {
  const model = modelId.toLowerCase().replace(/_/g, '-');
  const protocol = source.protocol ?? 'openai-chat';
  if (source.kind === 'beholdd') {
    const architectures = source.nativeBeholdd?.architectures;
    if (architectures?.length === 1 && architectures[0] === 'laguna' && protocol === 'openai-chat') {
      return { levels: ['default', 'off'], mechanism: 'native-laguna',
        description: 'Uses Laguna’s native thinking switch.' };
    }
    return disabled('This runtime does not expose a per-request thinking control.');
  }
  if (protocol === 'anthropic-messages') {
    const adaptive = /claude[-.](?:opus[-.]4[-.][678]|sonnet[-.]4[-.]6|(?:opus|sonnet)[-.]5|haiku[-.]5[-.]5|mythos|fable)/.test(model);
    const manual = /claude[-.](?:3[-.]7[-.]sonnet|(?:opus|sonnet|haiku)[-.]4|(?:opus|sonnet)[-.]4[-.]?[015])/.test(model);
    if (!adaptive && !manual) return disabled('No supported thinking control is known for this model.');
    const alwaysOn = /claude[-.](?:mythos|fable|opus[-.]5[-.][56]|sonnet[-.]5[-.]6)/.test(model);
    return { levels: levels(!alwaysOn, true), mechanism: adaptive ? 'anthropic-adaptive' : 'anthropic-budget',
      description: adaptive ? 'Controls adaptive reasoning effort.' : 'Sets a thinking token budget within the maximum reply.' };
  }
  const gptOss = /gpt-oss/.test(model);
  const openAI = /(?:^|\/)(?:o[134](?:-|$)|gpt-[56](?:[.-]|$))/.test(model) && !/chat-latest/.test(model);
  if (openAI || gptOss) {
    if (/o1-(?:mini|preview)/.test(model)) return disabled('This model does not expose a reasoning effort setting.');
    // Dedicated pro models may reject low/medium. Leave their provider default alone.
    if (/-pro(?:-|$)/.test(model)) return disabled('This model uses its provider-managed reasoning mode.');
    const slug = model.slice(model.lastIndexOf('/') + 1).replace(/-\d{4}-\d{2}-\d{2}$/, '');
    const canDisable = /^gpt-5\.[12456](?:-mini|-nano|-sol|-terra|-luna)?$|^gpt-6(?:\.1-terra|-luna)$/.test(slug);
    const newerGpt = /^gpt-5\.6(?:-sol|-terra|-luna)?$|^gpt-6(?:-astra|-sol|-luna|\.1-sol|\.1-terra|\.2-astra|\.2-sol|\.3-astra)$/.test(slug);
    const legacyExtraHigh = /^gpt-5\.(?:2(?:-codex)?|3-codex|4(?:-mini|-nano)?|5)$/.test(slug) ||
      (slug === 'gpt-5.1-codex-max' && protocol === 'openai-responses');
    const supportsUltra = source.kind !== 'llama-cpp' && source.kind !== 'ollama' &&
      (newerGpt || legacyExtraHigh);
    const ultraEffort = protocol === 'openai-responses' && newerGpt ? 'max' : 'xhigh';
    return { levels: levels(canDisable, supportsUltra), mechanism: 'effort',
      ...(supportsUltra ? { ultraEffort } : {}),
      description: 'Controls the model’s native reasoning effort.' };
  }
  const thinkingVariant = !/coder|instruct|non-?thinking/.test(model);
  // Qwen4 has named template levels. Unlike Qwen3's token budget, it has no native Medium.
  // https://huggingface.co/Qwen/Qwen4-35B-A3B#thinking-control
  if (thinkingVariant && /\bqwen4(?:[-.:]|$)/.test(model) &&
      ((source.kind === 'llama-cpp' && protocol === 'openai-chat') || source.kind === 'ollama')) {
    return { levels: ['default', 'off', 'low', 'high', 'ultra'], mechanism: 'qwen4-effort',
      description: 'Uses Qwen4’s native reasoning effort. Ultra uses its extra-high setting.' };
  }
  const localThinking = thinkingVariant &&
    /qwen3|qwq|deepseek[-.]r1|deepseek[-.]v[34][-.][12]|deepseek[-.]v4|glm[-.]4[-.][567]|glm[-.]5|nemotron|mimo|openmythos|kimi[-.]k2[-.]thinking|seed[-.]oss/.test(model);
  if (localThinking && source.kind === 'llama-cpp' && protocol === 'openai-chat') {
    return { levels: levels(true, true), mechanism: 'llama-budget', description: 'Low, medium, high, and Ultra allow up to 1k, 4k, 8k, and 16k thinking tokens, within the maximum reply.' };
  }
  if (localThinking && source.kind === 'ollama') {
    return { levels: levels(true), mechanism: 'effort', description: 'Uses Ollama’s thinking control. Models with an on/off switch treat low, medium, and high as enabled.' };
  }
  return disabled('No supported thinking control is known for this source and model.');
}

/** Provider controls are optional: default and unsupported selections leave the wire body alone. */
export function thinkingParameters(source: Source, request: Pick<ChatRequest, 'model' | 'thinkingLevel' | 'maxTokens'>): Record<string, unknown> {
  const level = request.thinkingLevel ?? 'default';
  const support = thinkingSupport(source, request.model);
  if (level === 'default' || !support.levels.includes(level)) return {};
  if (support.mechanism === 'native-laguna') return { enable_thinking: false };
  if (support.mechanism === 'qwen4-effort') {
    const effort = level === 'ultra' ? 'xhigh' : level;
    // Qwen4's template accepts “off” directly. The OpenAI-style llama.cpp shim interprets
    // top-level “off” itself, so set the template argument to preserve the native value.
    if (source.kind === 'llama-cpp') return { chat_template_kwargs: { reasoning_effort: effort, enable_thinking: level !== 'off' } };
    return source.protocol === 'openai-responses' ? { reasoning: { effort } } : { reasoning_effort: effort };
  }
  if (support.mechanism === 'effort') {
    const effort = level === 'off' ? 'none' : level === 'ultra' ? support.ultraEffort : level;
    return source.protocol === 'openai-responses' ? { reasoning: { effort } } : { reasoning_effort: effort };
  }
  if (support.mechanism === 'anthropic-adaptive') {
    return level === 'off' ? { thinking: { type: 'disabled' } }
      : { thinking: { type: 'adaptive' }, output_config: { effort: level === 'ultra' ? 'max' : level } };
  }
  if (support.mechanism === 'anthropic-budget') {
    if (level === 'off') return { thinking: { type: 'disabled' } };
    const ceiling = (request.maxTokens ?? 4096) - 1;
    if (ceiling < 1024) throw new Error('This model needs a maximum reply of at least 1,025 tokens to enable thinking.');
    const budget = Math.min(budgets[level], ceiling);
    return { thinking: { type: 'enabled', budget_tokens: budget } };
  }
  if (support.mechanism === 'llama-budget') {
    const budget = level === 'off' ? 0 : Math.min(budgets[level], Math.max(0, (request.maxTokens ?? 4096) - 1));
    return { reasoning_budget_tokens: budget, ...(level === 'off' ? { reasoning_effort: 'none' } : {}), chat_template_kwargs: { enable_thinking: level !== 'off' } };
  }
  return {};
}

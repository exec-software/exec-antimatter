import { isThinkingLevel } from '../api/thinking';
import type { ThinkingLevel } from '../api/types';
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_MAX_TOOL_CALLS, toolCallCap } from '../api/toolArguments';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from './privateState';

/**
 * What each model can actually hold.
 *
 * Antimatter used to send `max_tokens: 4096` to everything and never think about the context
 * window at all, which is wrong in both directions: it caps a model that could write far more,
 * and it says nothing about the input side, so a long conversation silently overflows whatever
 * the server's real limit is.
 *
 * A profile is per model, not per app. It is resolved from the most specific thing that knows:
 *
 *   override   what you set by hand in Settings, which always wins
 *   server     what the server reported when the source was probed — the only authority
 *   known      a table of published windows, matched on the model id
 *   default    a deliberately small, safe guess for a model nobody recognises
 *
 * The source is carried through to the UI so a number nobody verified never looks like one
 * that was measured.
 */

export type ProfileSource = 'override' | 'server' | 'known' | 'default';

export interface ModelProfile {
  thinkingLevel: ThinkingLevel;
  modelId: string;
  /** Optional model-specific standing brief, composed before Antimatter's safety grounding. */
  instructions?: string;
  /** Total tokens the model can attend to, prompt plus completion. */
  contextTokens: number;
  /** Ceiling on one reply. Never more than a sensible slice of the window. */
  maxOutputTokens: number;
  /** The most tool calls one reply of this model's may ask for at once. */
  maxToolCallsPerMessage: number;
  contextSource: ProfileSource;
  outputSource: ProfileSource;
  toolCallSource: ProfileSource;
  /** Summarize what is about to fall out of the window rather than dropping it. */
  compaction: 'summarize' | 'drop';
}

export interface ProfileOverride {
  thinkingLevel?: ThinkingLevel;
  instructions?: string;
  contextTokens?: number;
  maxOutputTokens?: number;
  maxToolCallsPerMessage?: number;
  compaction?: 'summarize' | 'drop';
}

/** A smaller engine allocation must leave prompt space as well as fit the completion itself. */
export function withEngineContext(profile: ModelProfile, contextLimit: number | null): ModelProfile {
  if (!contextLimit || profile.contextTokens <= contextLimit) return profile;
  const outputLimit = Math.max(1, Math.floor(contextLimit / 4));
  return { ...profile, contextTokens: contextLimit, contextSource: 'server',
    maxOutputTokens: Math.min(profile.maxOutputTokens, outputLimit),
    ...(profile.maxOutputTokens > outputLimit ? { outputSource: 'server' as const } : {}) };
}

interface StoreFile {
  version: 1;
  /** Keyed `<providerId>::<modelId>`, so the same model name on two servers stays separate. */
  overrides: Record<string, ProfileOverride>;
}

/**
 * Published context windows, matched longest-pattern-first against the model id. These are the
 * model's own documented limit, which is not always what a given server will accept — a server
 * that reports its own number overrides all of this.
 */
const KNOWN: [RegExp, number][] = [
  // First match wins, so the omni line has to precede the general `qwen3` one below. Its
  // window really is 65536 (`qwen3vlmoe.context_length` in the checkpoint) — a quarter of
  // what its coder siblings carry, and half of what `qwen3` alone would have claimed here.
  // Overstating a window is the expensive direction: the prompt is built to fill it and the
  // server truncates the far end, so the turn loses its oldest messages without saying so.
  [/qwen3-omni/i, 65_536],
  [/qwen3-coder|qwen3\.5|qwen3-next/i, 262_144],
  [/qwen3|qwen-?3/i, 131_072],
  [/qwen2\.5-coder|qwen2\.5/i, 131_072],
  [/llama-?3\.[123]|llama-?3\.3/i, 131_072],
  [/llama-?3/i, 8_192],
  // DeepSeek V4 Flash carries 1,048,576 — `deepseek4.context_length` in the checkpoint, which
  // YaRN reaches at factor 16 over a 65,536 training window. It needs a line of its own: the
  // `v?[23]` pattern below never matched a v4 id, so a model with the largest window in this
  // table fell all the way through to DEFAULT_CONTEXT's 8,192. beholdd reports `ctx_size` and
  // so overrides this with whatever BEHOLDD_CTX it was started on (131,072 here); the number
  // below is the model's own documented limit, for a source that reports nothing.
  [/deepseek-?v?4/i, 1_048_576],
  [/deepseek-?(coder-?)?v?[23]/i, 131_072],
  [/mistral-?(large|nemo)|mixtral/i, 131_072],
  [/codestral/i, 262_144],
  [/gemma-?[23]/i, 8_192],
  [/phi-?4/i, 16_384],
  [/gpt-oss/i, 131_072],
  [/nemotron/i, 131_072],
  [/gpt-4\.1|gpt-4o|o[34]-/i, 128_000],
  [/claude/i, 200_000],
];

/**
 * How wide a batch each model may ask for, matched longest-pattern-first against the model id.
 *
 * A cap is not a judgement about a model's ability; it is what its failure looks like. Most
 * models that overreach do so by a few calls. Some do it by a thousand: MiMo, asked to read its
 * way around a repository with a nearly full window, twice emitted a batch of degenerate
 * `read_file` calls — 1,306 on one reply, 433 on another — walking the same handful of files at
 * drifting line offsets. Every one of those was decoded at the same cost as any other token, so
 * the turn spent sixteen and then thirty-four minutes producing calls that the window could
 * never have carried, and from the outside it looked like a hang with the GPUs at forty percent.
 *
 * So the number to pick is the one comfortably above what the model asks for when it is working
 * and far below what it asks for when it is lost. MiMo's healthy rounds here used one to six
 * calls, which makes sixteen generous and still cuts a runaway in about half a minute.
 */
const KNOWN_TOOL_CALLS: [RegExp, number][] = [[/mimo/i, 16]];

/**
 * How long one reply may run for a model whose thinking is billed as output, matched
 * longest-pattern-first against the model id.
 *
 * `OUTPUT_CEILING` below is a lid on what any reply may ask for. This is the narrower question of
 * what a particular model does with that lid, and it is a two-sided number, because the output
 * reservation is taken out of the same window the prompt has to live in — see `promptBudget`.
 *
 * Measured here, on a four-hour MiMo session that read 207 files and wrote nothing. Its decode
 * held 16 tok/s from the first turn to the last, so nothing was slow; each turn simply spent
 * 11,000-12,400 tokens deliberating and emitted about 300 of them as text and tool calls. At the
 * 32,768 lid one turn may run thirty-four minutes at that rate. The reservation cost as much as
 * the delay did: on a 131,072 window it left a prompt that compacted to 57,043 tokens, so files
 * fell out of the window faster than the model could read them — 73% of its reads were re-reads,
 * and `src/main/index.ts` was read twenty-eight times.
 *
 * Giving reservation back is exactly 0.9 tokens of budget per token, and 0.7 of that again in
 * room before compaction. Cutting 32,768 to 12,288 did what it was meant to: on the next session
 * re-reads fell from 73% to 35% and tool results from 195,000 tokens to 66,000.
 *
 * But 12,288 was set at the top of the observed range rather than above it, and carbon e2b3a672
 * then spent 811 seconds thinking in one round, hit the lid with nothing written, and ended a
 * turn that was 97 tool calls and an hour and a half deep. The range was never a ceiling: MiMo's
 * per-round deliberation grows with the conversation — 600 tokens early, 10,439 at the fifty-
 * minute mark — so a cap level with the peak is a cap that gets hit.
 *
 * 16,384 clears the largest round yet measured by about a third and still returns 16,384 tokens
 * of reservation against the original. It is the second line of defence rather than the first:
 * the loop now carries a turn on through a round the lid cut off (see RAN_OUT_THINKING), so
 * reaching this costs a round rather than the turn.
 *
 * Qwen3-Coder is here for the other reason. It does not think aloud, so its replies are answer
 * and tool arguments and nothing else — across 319 rounds of `qwen3-coder-30b` on this box the
 * largest was 5,473 tokens. Left at the share it would reserve 32,768 for output it never writes
 * and hand the conversation a budget of 81,496 against MiMo's 96,242, which is the smaller window
 * and the sooner compaction for no gain at all. 16,384 is three times the largest reply measured
 * — clear of the peak rather than level with it, which is the mistake the line above records.
 */
const KNOWN_OUTPUT: [RegExp, number][] = [
  [/mimo/i, 16_384],
  [/qwen3-coder/i, 16_384],
];

/** Small enough to be safe on a server nobody has asked, large enough to hold a conversation. */
const DEFAULT_CONTEXT = 8_192;
/** Output is capped at a share of the window so a reply can never crowd out its own prompt. */
const OUTPUT_SHARE = 0.25;
/**
 * The most a reply may be allowed, whatever the window.
 *
 * Raised from 8192, which a reasoning model reaches without writing much: its thinking is
 * billed as completion, so a long deliberation followed by a whole-file `write_file` ran out
 * mid-call and had to be recovered from. The share above still does the real work — a small
 * model's window is unaffected — and this only lifts the lid for the large ones.
 */
const OUTPUT_CEILING = 32_768;
const OUTPUT_FLOOR = 512;

/** Electron owns the real userData path; main sets it once at startup. */
let configPath = join(homedir(), '.antimatter', 'model-profiles.json');
let cache: StoreFile | null = null;

export const useConfigPath = (path: string): void => {
  configPath = path;
  cache = null;
};

const key = (providerId: string, modelId: string) => `${providerId}::${modelId}`;

const read = (): StoreFile => {
  if (cache) return cache;
  const ownsDirectory = migratePrivateDirectory(dirname(configPath));
  if (!existsSync(configPath)) {
    cache = { version: 1, overrides: {} };
    return cache;
  }
  if (ownsDirectory) migratePrivateFile(configPath);
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as StoreFile;
    cache = parsed?.version === 1 && parsed.overrides ? parsed : { version: 1, overrides: {} };
  } catch (error) {
    console.error('[profiles] unreadable store, starting empty:', error);
    cache = { version: 1, overrides: {} };
  }
  return cache;
};

const write = (next: StoreFile) => {
  writePrivateFileAtomic(configPath, `${JSON.stringify(next, null, 2)}\n`);
  cache = next;
};

const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;

const knownContext = (modelId: string): number | null =>
  KNOWN.find(([pattern]) => pattern.test(modelId))?.[1] ?? null;

const knownToolCalls = (modelId: string): number | null =>
  KNOWN_TOOL_CALLS.find(([pattern]) => pattern.test(modelId))?.[1] ?? null;

const knownOutput = (modelId: string): number | null =>
  KNOWN_OUTPUT.find(([pattern]) => pattern.test(modelId))?.[1] ?? null;

/** A reply may use a quarter of the window, within reason, so the prompt keeps the rest. */
const defaultOutput = (contextTokens: number): number =>
  Math.max(OUTPUT_FLOOR, Math.min(OUTPUT_CEILING, Math.floor(contextTokens * OUTPUT_SHARE)));

export interface ResolveInput {
  providerId: string;
  modelId: string;
  /** What the source reported for this model when it was last probed, if anything. */
  serverContextTokens?: number | null;
}

export function resolve({ providerId, modelId, serverContextTokens }: ResolveInput): ModelProfile {
  const override = read().overrides[key(providerId, modelId)] ?? {};
  const fromServer = positive(serverContextTokens);
  const fromKnown = knownContext(modelId);

  const contextTokens = positive(override.contextTokens) ?? fromServer ?? fromKnown ?? DEFAULT_CONTEXT;
  const contextSource: ProfileSource = positive(override.contextTokens)
    ? 'override'
    : fromServer
      ? 'server'
      : fromKnown
        ? 'known'
        : 'default';

  const overrideOutput = positive(override.maxOutputTokens);
  const overrideToolCalls = positive(override.maxToolCallsPerMessage);
  const fromKnownToolCalls = knownToolCalls(modelId);
  // A model-specific cap is a ceiling on the share, never a floor under it: a 16k window's
  // quarter is smaller than any entry in the table and stays smaller.
  const fromKnownOutput = knownOutput(modelId);
  const output = overrideOutput ?? Math.min(fromKnownOutput ?? OUTPUT_CEILING, defaultOutput(contextTokens));
  return {
    modelId,
    thinkingLevel: isThinkingLevel(override.thinkingLevel) ? override.thinkingLevel : 'default',
    instructions: typeof override.instructions === 'string' ? override.instructions.trim() : '',
    contextTokens,
    // An override is still bounded by the window: asking for more output than the model can
    // hold is not a preference, it is a request the server will reject.
    maxOutputTokens: Math.min(output, contextTokens),
    maxToolCallsPerMessage: toolCallCap(overrideToolCalls ?? fromKnownToolCalls ?? DEFAULT_MAX_TOOL_CALLS),
    contextSource,
    outputSource: overrideOutput
      ? 'override'
      : fromKnownOutput && fromKnownOutput < defaultOutput(contextTokens)
        ? 'known'
        : contextSource === 'override'
          ? 'override'
          : contextSource,
    toolCallSource: overrideToolCalls ? 'override' : fromKnownToolCalls ? 'known' : 'default',
    compaction: override.compaction ?? 'summarize',
  };
}

export function setOverride(providerId: string, modelId: string, patch: ProfileOverride | null): void {
  if (patch?.thinkingLevel !== undefined && !isThinkingLevel(patch.thinkingLevel)) throw new Error('Unknown thinking level.');
  const current = read();
  const overrides = { ...current.overrides };
  if (patch === null) delete overrides[key(providerId, modelId)];
  else overrides[key(providerId, modelId)] = { ...overrides[key(providerId, modelId)], ...patch };
  write({ ...current, overrides });
}

export const overrides = (): Record<string, ProfileOverride> => ({ ...read().overrides });

export const storeLocation = () => configPath;

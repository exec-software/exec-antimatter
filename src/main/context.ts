import type { Message } from '../api/types';
import type { ModelProfile } from './modelProfiles';

/**
 * Keeping a conversation inside the model's window.
 *
 * The renderer never loses anything: the thread keeps every message it ever had. This decides
 * only what is *sent*, and it decides it fresh on every turn — which is what makes it rolling
 * rather than a one-time truncation.
 *
 * What survives is chosen by what a model actually needs to keep working: the first user turn,
 * because it is the task and everything after it is in service of it; and the most recent turns,
 * because that is where the conversation actually is. The middle is what gets compacted.
 */

/**
 * Tokens per character, for planning only.
 *
 * There is no tokenizer here — one per model family would be a large dependency for a number
 * that only has to be close. English averages about four characters per token and code rather
 * fewer, so this errs low (more tokens per character than reality) on purpose: overestimating
 * the prompt compacts a little early, while underestimating it overflows the window, and only
 * one of those is recoverable.
 */
const CHARS_PER_TOKEN = 3.2;
/** Every message carries role and delimiter tokens the content does not account for. */
const PER_MESSAGE_OVERHEAD = 4;
/**
 * Tool definitions are re-sent on every turn and every round of the tool loop. Antimatter's
 * seventeen serialize to about 6,900 characters — some 2,150 tokens by the estimate above — so
 * this reserves a little more, to leave room for the set growing without the prompt overflowing.
 */
const TOOLSET_TOKENS = 2_400;
/** Leave the window this much slack, for the toolset growing and the estimate being an estimate. */
const SAFETY = 0.1;
/** Never compact below this many recent messages; less is not a conversation. */
const MIN_RECENT = 4;

export const estimateTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

export const messageTokens = (message: Message): number =>
  estimateTokens(message.content ?? '') +
  PER_MESSAGE_OVERHEAD +
  (message.toolCalls?.reduce((total, call) => total + estimateTokens(call.function.arguments) + 8, 0) ?? 0);

export const conversationTokens = (messages: Message[]): number =>
  messages.reduce((total, message) => total + messageTokens(message), 0);

export interface FitResult {
  messages: Message[];
  /** How many of `messages` are the preserved opening, so a notice can be spliced after it. */
  headCount: number;
  /** How many messages were folded away; 0 when the whole conversation fit. */
  compacted: number;
  estimatedTokens: number;
  budgetTokens: number;
  /** Set when the caller should summarize `dropped` and re-fit with the summary. */
  dropped: Message[];
}

/**
 * The room a prompt has: the window, less the reply, less the tools, less a safety margin.
 */
export function promptBudget(profile: ModelProfile, useTools: boolean): number {
  const reserved = profile.maxOutputTokens + (useTools ? TOOLSET_TOKENS : 0);
  return Math.max(512, Math.floor((profile.contextTokens - reserved) * (1 - SAFETY)));
}

/**
 * Drops from the middle until the conversation fits, keeping the opening and the most recent
 * exchanges. A tool result is never separated from the call it answers: an orphaned `role: tool`
 * message is a protocol error on most servers, not merely confusing.
 *
 * The opening is the system message, if there is one, plus the first user turn. The system
 * message has to survive at any length — it is what tells the model its tools are real, and a
 * long conversation is exactly when it is most likely to start doubting that.
 */
export function fitToBudget(messages: Message[], budgetTokens: number): FitResult {
  const head: Message[] = [];
  if (messages[0]?.role === 'system') head.push(messages[0]);
  const firstUser = messages[head.length];
  if (firstUser?.role === 'user') head.push(firstUser);

  const total = conversationTokens(messages);
  if (total <= budgetTokens || messages.length <= MIN_RECENT + head.length) {
    return { messages, headCount: 0, compacted: 0, estimatedTokens: total, budgetTokens, dropped: [] };
  }

  const headTokens = head.reduce((sum, message) => sum + messageTokens(message), 0);

  // Walk backwards taking whole exchanges until the next one would not fit.
  const tail: Message[] = [];
  let used = headTokens;
  for (let index = messages.length - 1; index >= head.length; index -= 1) {
    const message = messages[index];
    const cost = messageTokens(message);
    if (used + cost > budgetTokens && tail.length >= MIN_RECENT) break;
    tail.unshift(message);
    used += cost;
  }

  // A tool result whose assistant call was left behind would arrive with nothing to answer.
  while (tail.length && tail[0].role === 'tool') {
    used -= messageTokens(tail[0]);
    tail.shift();
  }

  const dropped = messages.slice(head.length, messages.length - tail.length);
  return {
    messages: [...head, ...tail],
    headCount: head.length,
    compacted: dropped.length,
    estimatedTokens: used,
    budgetTokens,
    dropped,
  };
}

/** The marker that stands in for what was dropped, so the model knows the gap is there. */
export const compactionNotice = (count: number, summary?: string): Message => ({
  id: `compaction_${Date.now()}`,
  role: 'user',
  content: summary
    ? `[Earlier in this conversation — ${count} messages, summarized]\n\n${summary}`
    : `[${count} earlier messages were dropped to stay inside this model's context window. ` +
      `Ask if you need something from them.]`,
});

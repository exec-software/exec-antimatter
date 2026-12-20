import type { Message } from '../types';
import { buildGuidanceTranscriptParts } from './conversationGuidance';

const MAX_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 4_000;
const MAX_HISTORY_CHARS = 16_000;

function assistantText(message: Message): string {
  const meta = message.meta;
  if (meta?.failed || meta?.operationalError ||
      (meta?.chunks !== undefined && meta.finishedAt === undefined) ||
      meta?.tools?.some((tool) => tool.awaitingApproval || tool.status === 'pending' || tool.status === 'running')) return '';

  // Some providers and legacy imports expose internal channels inline in assistant text.
  return message.content
    .replace(/<(think|analysis|tool_call|tool_result|tool_response)(?:[ \t]+[^>\r\n]*)?>[\s\S]*?(?:<\/\1[ \t]*>|$)/gi, '')
    .replace(/(?:^|\r?\n)[ \t]*(?:\[TOOL_CALLS\]|<\|tool_calls?_start\|>)[\s\S]*$/, '');
}

function clipText(content: string, limit: number): string {
  if (content.length <= limit) return content;
  if (limit <= 3) return '';
  // Preserve both the opening description and the latest instruction in a long message.
  const head = Math.floor((limit - 3) / 2);
  const tail = limit - 3 - head;
  return `${content.slice(0, head).replace(/[\uD800-\uDBFF]$/, '')}\n…\n${content.slice(-tail).replace(/^[\uDC00-\uDFFF]/, '')}`;
}

/** Copy visible prose through an inclusive checkpoint into a fresh conversation. */
export function prepareRecoveryHistory(messages: readonly Message[], throughMessageId?: string): Message[] {
  const cutoff = throughMessageId === undefined
    ? messages.length - 1
    : messages.findIndex((message) => message.id === throughMessageId);
  const recovered: Message[] = [];
  let remaining = MAX_HISTORY_CHARS;

  for (let index = cutoff; index >= 0 && remaining > 0 && recovered.length < MAX_MESSAGES; index--) {
    const message = messages[index];
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    const parts = message.role === 'user' ? [{ role: 'user' as const, content: message.content, at: message.meta?.createdAt ?? 0 }]
      : buildGuidanceTranscriptParts(assistantText(message), [], message.meta?.voiceGuidance, message.meta?.typedGuidance).flatMap<{ role: 'user' | 'assistant'; content: string; at: number }>(part =>
        part.kind === 'text' ? [{ role: 'assistant' as const, content: part.text, at: message.meta?.createdAt ?? 0 }]
          : (part.kind === 'typed' || part.kind === 'voice') && part.guidance.status === 'delivered'
            ? [{ role: 'user' as const, content: part.guidance.text, at: part.guidance.at }] : []);
    for (let cursor = parts.length - 1; cursor >= 0 && remaining > 0 && recovered.length < MAX_MESSAGES; cursor--) {
      const part = parts[cursor];
      const content = clipText(part.content.trim(), Math.min(remaining, MAX_MESSAGE_CHARS));
      if (!content) continue;
      // Explicit fields and fresh IDs prevent tool, reasoning, or attachment identities carrying over.
      recovered.push({ id: crypto.randomUUID(), role: part.role, content, meta: { createdAt: part.at } });
      remaining -= content.length;
    }
  }

  recovered.reverse();
  const firstUser = recovered.findIndex((message) => message.role === 'user');
  return firstUser < 0 ? [] : recovered.slice(firstUser);
}

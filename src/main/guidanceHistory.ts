import { createHash } from 'node:crypto';
import type { Message } from '../api/types';
import type { VoiceGuidance } from '../api/voice';
import { normalizeTypedGuidance } from '../api/typedGuidance';

export const MAX_GUIDANCE_HISTORY_NOTES = 256;
export const MAX_GUIDANCE_HISTORY_CHARACTERS = 64_000;
type Entry = { kind: 'voice' | 'typed'; id: string; text: string; at: number; contentOffset: number };
const identity = (prefix: string, messageId: string, id: string | number) =>
  `${prefix}:${createHash('sha256').update(JSON.stringify([messageId, id])).digest('hex').slice(0, 32)}`;

function voiceEntry(raw: unknown, length: number): raw is VoiceGuidance {
  if (!raw || typeof raw !== 'object') return false;
  const entry = raw as Partial<VoiceGuidance>;
  return typeof entry.id === 'string' && /^[a-zA-Z\d_-]{1,100}$/.test(entry.id) &&
    typeof entry.text === 'string' && !!entry.text.trim() && entry.text.length <= 4_000 && entry.status === 'delivered' &&
    typeof entry.at === 'number' && Number.isFinite(entry.at) && entry.at >= 0 &&
    Number.isSafeInteger(entry.contentOffset) && entry.contentOffset! >= 0 && entry.contentOffset! <= length;
}

/** Visible fallback only. Expanded transcripts already contain these human messages. */
export function restoreDeliveredGuidanceHistory(
  messages: readonly Message[],
  voiceByMessage: ReadonlyMap<string, readonly unknown[]>,
  typedByMessage: ReadonlyMap<string, readonly unknown[]>,
): Message[] {
  const selected = new Map<number, Entry[]>();
  const existingIds = new Set(messages.map(message => message.id));
  const seen = new Set<string>();
  let count = 0; let characters = 0;
  for (let index = messages.length - 1; index >= 0 && count < MAX_GUIDANCE_HISTORY_NOTES; index--) {
    const message = messages[index];
    if (message.role !== 'assistant' || message.toolCalls?.length || typeof message.content !== 'string') continue;
    const unique = new Map<string, Entry>();
    for (const entry of (voiceByMessage.get(message.id) ?? []).slice(0, 256)) {
      if (voiceEntry(entry, message.content.length) && !unique.has(`voice:${entry.id}`)) {
        unique.set(`voice:${entry.id}`, { ...entry, kind: 'voice' });
      }
    }
    for (const entry of normalizeTypedGuidance(typedByMessage.get(message.id))) {
      if (entry.status !== 'delivered') continue;
      // A durable receipt can precede the last streamed text checkpoint during a crash.
      unique.set(`typed:${entry.id}`, { ...entry, kind: 'typed', contentOffset: Math.min(message.content.length, entry.contentOffset) });
    }
    const entries = [...unique.values()].sort((left, right) => left.contentOffset - right.contentOffset || left.at - right.at);
    const keep: Entry[] = [];
    for (let cursor = entries.length - 1; cursor >= 0 && count < MAX_GUIDANCE_HISTORY_NOTES; cursor--) {
      const entry = entries[cursor]; const key = `${entry.kind}:${entry.id}`;
      if (seen.has(key) || existingIds.has(identity(`${entry.kind}-history`, message.id, entry.id))) continue;
      seen.add(key);
      if (characters + entry.text.length > MAX_GUIDANCE_HISTORY_CHARACTERS) continue;
      characters += entry.text.length; count++; keep.unshift(entry);
    }
    if (keep.length) selected.set(index, keep);
  }
  const result: Message[] = [];
  messages.forEach((message, index) => {
    const entries = selected.get(index);
    if (!entries) { result.push(message); return; }
    let offset = 0; let keptOriginalId = false;
    const assistantPart = (end: number) => {
      if (end <= offset) return;
      result.push({ ...message, id: keptOriginalId ? identity('guidance-part', message.id, offset) : message.id,
        content: message.content.slice(offset, end) });
      keptOriginalId = true; offset = end;
    };
    for (const entry of entries) {
      assistantPart(entry.contentOffset);
      result.push({ id: identity(`${entry.kind}-history`, message.id, entry.id), role: 'user', userOrigin: 'human', content: entry.text });
    }
    assistantPart(message.content.length);
    if (!keptOriginalId) result.push(message);
  });
  return result;
}

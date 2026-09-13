import type { Message } from '../api/types';

/**
 * The renderer stores the messages people can see, while the model also needs the hidden tool
 * calls and tool results from earlier turns.  Those two representations deliberately have
 * different message ids, so continuity is tracked with explicit visible aliases rather than by
 * pretending the renderer knows about the internal transcript.
 */
interface StoredTranscript {
  messages: Message[];
  visibleIds: Set<string>;
}

const transcripts = new Map<string, StoredTranscript>();
const MAX_TRANSCRIPTS = 8;

export function remember(threadId: string, messages: Message[], visibleIds: Iterable<string>): void {
  transcripts.delete(threadId);
  transcripts.set(threadId, { messages: [...messages], visibleIds: new Set(visibleIds) });

  while (transcripts.size > MAX_TRANSCRIPTS) {
    const oldest = transcripts.keys().next().value;
    if (oldest === undefined) break;
    transcripts.delete(oldest);
  }
}

/**
 * Resume only when every visible history row belongs to the transcript we cached for this
 * thread. The final incoming message is new and is appended to the expanded internal history.
 */
export function resume(threadId: string | undefined, incoming: Message[]): Message[] | null {
  if (!threadId || incoming.length < 2) return null;
  const kept = transcripts.get(threadId);
  if (!kept?.messages.length) return null;

  const history = incoming.slice(0, -1);
  if (!history.every((message) => kept.visibleIds.has(message.id))) return null;

  return [...kept.messages, incoming[incoming.length - 1]];
}

/** Test and shutdown helper; runtime callers normally rely on the bounded LRU above. */
export function clear(): void {
  transcripts.clear();
}

import type { Message as RequestMessage } from '../../../src/api/types';
import type { Message } from '../types';

/** Snapshot visible history plus the new user row before adding the empty assistant placeholder. */
export function conversationRequestMessages(history: readonly Message[], user: Message): RequestMessage[] {
  return [...history, user].map((message) => ({
    id: message.id,
    role: message.role,
    // Attachments are inlined so any OpenAI-compatible model can read them.
    content: [message.content, ...(message.attachments ?? []).map((file) => `<file name="${file.name}">\n${file.content}\n</file>`)]
      .filter(Boolean)
      .join('\n\n'),
  }));
}

import type { Message, Role } from './types';

export interface VisibleRequestMessage {
  id: string;
  role: Role;
  content: string;
  attachments?: readonly { name: string; content?: string }[];
}

/** Preserve the same visible history when a conversation switches between desktop and phone. */
export function visibleRequestMessages(messages: readonly VisibleRequestMessage[]): Message[] {
  return messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: [message.content, ...(message.attachments ?? [])
      .filter((file) => typeof file.content === 'string')
      .map((file) => `<file name="${file.name}">\n${file.content}\n</file>`)]
      .filter(Boolean)
      .join('\n\n'),
  }));
}

import { isAwaitingReply } from '../../lib/telemetry';
import { useFollowScroll } from '../../lib/useFollowScroll';
import type { Message } from '../../types';
import { ChatMessageBubble } from './ChatMessageBubble';

interface Props {
  messages: Message[];
  isStreaming: boolean;
  pinnedMessageIds: Set<string>;
  onTogglePin: (message: Message) => void;
}

/** Transcript view: the conversation as chat bubbles. */
export function ChatHistory({ messages, isStreaming, pinnedMessageIds, onTogglePin }: Props) {
  const { scrollRef, onScroll } = useFollowScroll(messages.length, messages);

  return (
    <div ref={scrollRef} onScroll={onScroll} className="absolute inset-0 overflow-y-auto px-4 py-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        {messages.map((message, index) => (
          <ChatMessageBubble
            key={message.id}
            message={message}
            isPending={isAwaitingReply(message, index === messages.length - 1, isStreaming)}
            isPinned={pinnedMessageIds.has(message.id)}
            onTogglePin={() => onTogglePin(message)}
          />
        ))}
      </div>
    </div>
  );
}

import { Sparkles } from 'lucide-react';
import type { Message } from '../../types';
import { ChatMessageBubble } from './ChatMessageBubble';

interface Props {
  messages: Message[];
  isStreaming: boolean;
  pinnedMessageIds: Set<string>;
  onTogglePin: (message: Message) => void;
}

export function ChatHistory({ messages, isStreaming, pinnedMessageIds, onTogglePin }: Props) {
  const lastMessage = messages[messages.length - 1];
  const showTypingPulse = isStreaming && lastMessage?.role === 'assistant' && lastMessage.content.length === 0;

  return (
    <div className="absolute inset-0 overflow-y-auto px-4 py-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        {messages.map((message) => (
          <ChatMessageBubble
            key={message.id}
            message={message}
            isPinned={pinnedMessageIds.has(message.id)}
            onTogglePin={() => onTogglePin(message)}
          />
        ))}

        {showTypingPulse && (
          <div className="flex items-center gap-2 pl-1 text-xs text-ink-3">
            <Sparkles size={12} className="animate-pulse text-accent" />
            Antimatter is composing…
          </div>
        )}
      </div>
    </div>
  );
}

import { ArrowDown } from 'lucide-react';
import { isActiveReply } from '../../lib/telemetry';
import { useFollowScroll } from '../../lib/useFollowScroll';
import type { Message } from '../../types';
import { ChatMessageBubble } from './ChatMessageBubble';

interface Props {
  messages: Message[];
  isStreaming: boolean;
  pinnedMessageIds: Set<string>;
  onTogglePin: (message: Message) => void;
}

/**
 * Transcript: the conversation, read as a conversation.
 *
 * A reading column rather than the full pane — a reply set across 1,400 pixels is not readable —
 * with the turns spaced far enough apart to be separate thoughts. Atlas is the view for density;
 * this one is for following what was said.
 */
export function ChatHistory({ messages, isStreaming, pinnedMessageIds, onTogglePin }: Props) {
  const { scrollRef, contentRef, onScroll, hasNewActivity, jumpToLatest } = useFollowScroll(
    messages.length,
    messages,
    { preservePosition: true }
  );

  return (
    <div className="absolute inset-0">
      <div ref={scrollRef} onScroll={onScroll} className="absolute inset-0 overflow-y-auto px-4 py-6">
        <div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col">
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const spacing =
              index === 0 ? '' : message.role === 'assistant' && previous?.role === 'user' ? 'mt-3' : 'mt-8';
            return (
              <div key={message.id} className={spacing}>
                <ChatMessageBubble
                  message={message}
                  isActive={isActiveReply(message, index === messages.length - 1, isStreaming)}
                  isPinned={pinnedMessageIds.has(message.id)}
                  onTogglePin={() => onTogglePin(message)}
                />
              </div>
            );
          })}
        </div>
      </div>

      {hasNewActivity && (
        <>
          <span role="status" aria-live="polite" className="sr-only">
            New conversation activity is available.
          </span>
          <button
            type="button"
            onClick={jumpToLatest}
            aria-label="Jump to latest conversation activity"
            className="absolute bottom-3 left-1/2 z-10 flex min-h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink-2 shadow-lg shadow-black/35 transition hover:border-ink-3 hover:bg-surface-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          >
            <ArrowDown size={14} aria-hidden="true" />
            New activity
          </button>
        </>
      )}
    </div>
  );
}

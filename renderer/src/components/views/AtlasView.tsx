import { Atom, User } from 'lucide-react';
import { describeTurn, formatClock, formatSeconds, isAwaitingReply } from '../../lib/telemetry';
import { useFollowScroll } from '../../lib/useFollowScroll';
import type { Message } from '../../types';
import { MessageBody } from '../chat/MessageBody';
import { PinToggle } from '../chat/PinToggle';

/**
 * Atlas: the conversation as a document.
 *
 * It is described in the switcher as structured full-width cards, and until now it was neither
 * full width nor especially structured — the same centred reading column as the transcript, with
 * the same header line above the same body, which is why the two views were hard to tell apart.
 *
 * So: the whole pane, and a fixed gutter carrying who spoke, when, on what, and how long it took.
 * Everything identifying a turn lines up in a column you can run your eye down; the text takes
 * all the width it is given. Transcript is for reading a conversation, this is for scanning a
 * session.
 */

interface Props {
  messages: Message[];
  isStreaming: boolean;
  pinnedMessageIds: Set<string>;
  onTogglePin: (message: Message) => void;
}

export function AtlasView({ messages, isStreaming, pinnedMessageIds, onTogglePin }: Props) {
  const { scrollRef, onScroll } = useFollowScroll(messages.length, messages);
  const now = Date.now();

  return (
    <div ref={scrollRef} onScroll={onScroll} className="absolute inset-0 overflow-y-auto">
      <div className="w-full border-t border-line">
        {messages.map((message, index) => {
          const isUser = message.role === 'user';
          const turn = describeTurn(message, index, now);
          const isPinned = pinnedMessageIds.has(message.id);
          const rail = isUser ? 'border-l-primary/50' : turn.failed ? 'border-l-danger' : 'border-l-accent/60';

          return (
            <article
              key={message.id}
              className={`group flex min-w-0 gap-4 border-b border-l-[3px] border-line px-4 py-3 transition-colors hover:bg-surface-2/40 ${rail} ${
                isUser ? 'bg-surface-2/30' : ''
              }`}
            >
              {/* The gutter: everything that identifies the turn, in a column you can scan. */}
              <div className="w-[132px] shrink-0 space-y-0.5 pt-0.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
                  {isUser ? (
                    <User size={11} className="text-primary" />
                  ) : (
                    <Atom size={11} className="text-accent" />
                  )}
                  <span className={isUser ? 'text-primary' : 'text-accent'}>{isUser ? 'You' : 'Antimatter'}</span>
                </p>
                {turn.time && (
                  <p className="font-mono text-[10px] tabular-nums text-ink-3">{formatClock(turn.time)}</p>
                )}
                {!isUser && turn.model && (
                  <p className="truncate font-mono text-[10px] text-ink-3" title={turn.model}>
                    {turn.model}
                  </p>
                )}
                {!isUser && turn.latency !== null && (
                  <p className="font-mono text-[10px] tabular-nums text-ink-3">{formatSeconds(turn.latency)}</p>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <MessageBody
                  message={message}
                  isPending={isAwaitingReply(message, index === messages.length - 1, isStreaming)}
                />
              </div>

              {(message.content || turn.files > 0) && (
                <span
                  className={`shrink-0 pt-0.5 transition ${isPinned ? '' : 'opacity-0 group-hover:opacity-100'}`}
                >
                  <PinToggle isPinned={isPinned} onToggle={() => onTogglePin(message)} />
                </span>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

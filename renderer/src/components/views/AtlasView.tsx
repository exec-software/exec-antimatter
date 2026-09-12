import { Sparkles, User } from 'lucide-react';
import { describeTurn, formatClock, formatSeconds, isAwaitingReply } from '../../lib/telemetry';
import { useFollowScroll } from '../../lib/useFollowScroll';
import type { Message } from '../../types';
import { MessageBody } from '../chat/MessageBody';
import { PinToggle } from '../chat/PinToggle';

interface Props {
  messages: Message[];
  isStreaming: boolean;
  pinnedMessageIds: Set<string>;
  onTogglePin: (message: Message) => void;
}

/** Atlas: the Liz Observatory's structured transcript. Full-width cards, speaker as a left rail. */
export function AtlasView({ messages, isStreaming, pinnedMessageIds, onTogglePin }: Props) {
  const { scrollRef, onScroll } = useFollowScroll(messages.length, messages);
  const now = Date.now();

  return (
    <div ref={scrollRef} onScroll={onScroll} className="absolute inset-0 overflow-y-auto px-4 py-4">
      <div className="mx-auto w-full max-w-4xl border-t border-line">
        {messages.map((message, index) => {
          const isUser = message.role === 'user';
          const turn = describeTurn(message, index, now);
          const isPinned = pinnedMessageIds.has(message.id);
          const rail = isUser ? 'border-l-ink-3/60' : turn.failed ? 'border-l-danger' : 'border-l-accent';

          return (
            <article key={message.id} className={`group border-b border-l-[3px] border-line py-2.5 pl-3 pr-4 ${rail}`}>
              <header className="mb-1 flex items-center gap-2 text-[11px]">
                {isUser ? <User size={12} className="text-primary" /> : <Sparkles size={12} className="text-accent" />}
                <span className="font-semibold uppercase tracking-wide text-ink-2">{isUser ? 'You' : 'Antimatter'}</span>
                {turn.model && <span className="text-ink-3">{turn.model}</span>}
                {turn.time && (
                  <span className="font-mono text-[10px] tabular-nums text-ink-3">
                    {formatClock(turn.time)}
                    {!isUser && turn.latency !== null && ` · ${formatSeconds(turn.latency)}`}
                  </span>
                )}
                {(message.content || turn.files > 0) && (
                  <span
                    className={`ml-auto transition focus-within:opacity-100 group-hover:opacity-100 ${
                      isPinned ? '' : 'opacity-0'
                    }`}
                  >
                    <PinToggle isPinned={isPinned} onToggle={() => onTogglePin(message)} />
                  </span>
                )}
              </header>
              <MessageBody
                message={message}
                isPending={isAwaitingReply(message, index === messages.length - 1, isStreaming)}
              />
            </article>
          );
        })}
      </div>
    </div>
  );
}

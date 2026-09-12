import { Sparkles, User } from 'lucide-react';
import type { Message } from '../../types';
import { MessageBody } from './MessageBody';
import { PinToggle } from './PinToggle';

interface Props {
  message: Message;
  isPending: boolean;
  isPinned: boolean;
  onTogglePin: () => void;
}

export function ChatMessageBubble({ message, isPending, isPinned, onTogglePin }: Props) {
  const isUser = message.role === 'user';
  const hasContent = message.content.length > 0 || (message.attachments?.length ?? 0) > 0;

  return (
    <div className={`flex items-start ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[82%] rounded-lg border px-4 py-3 text-sm leading-relaxed ${
          isUser ? 'border-line bg-surface-3' : 'border-line-soft bg-surface-2'
        }`}
      >
        <div className="mb-1.5 flex items-center justify-between gap-4">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
            {isUser ? (
              <User size={12} className="text-primary" />
            ) : (
              <Sparkles size={12} className="text-accent" />
            )}
            {isUser ? 'You' : 'Antimatter'}
          </p>
          {hasContent && <PinToggle isPinned={isPinned} onToggle={onTogglePin} />}
        </div>
        <MessageBody message={message} isPending={isPending} />
      </div>
    </div>
  );
}

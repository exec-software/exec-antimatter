import { Atom, User } from 'lucide-react';
import type { Message } from '../../types';
import { MessageBody } from './MessageBody';
import { PinToggle } from './PinToggle';

/**
 * One turn in the transcript.
 *
 * The two speakers are drawn differently on purpose, and not only by which side they sit on.
 * Before this they were the same rounded box in two shades of near-black, an inch apart on a
 * palette where surface-2 and surface-3 differ by eight points of grey — so the "chat" view read
 * as a slightly ragged version of the structured one beside it.
 *
 * The reader is a box with the primary tint, the shape a chat bubble has, and it is short because
 * questions are short. The reply is not boxed at all: it is set against the page with a marker in
 * the margin, because it is the thing being read and a reply carrying a code block should not be
 * doing it inside an 82%-width card.
 */

interface Props {
  message: Message;
  isPending: boolean;
  isPinned: boolean;
  onTogglePin: () => void;
}

export function ChatMessageBubble({ message, isPending, isPinned, onTogglePin }: Props) {
  const isUser = message.role === 'user';
  const hasContent = message.content.length > 0 || (message.attachments?.length ?? 0) > 0;

  if (isUser) {
    return (
      <div className="group flex justify-end">
        <div className="flex max-w-[78%] min-w-0 items-start gap-2">
          <span
            className={`mt-1 shrink-0 transition ${isPinned ? '' : 'opacity-0 group-hover:opacity-100'}`}
          >
            {hasContent && <PinToggle isPinned={isPinned} onToggle={onTogglePin} />}
          </span>
          <div className="min-w-0 rounded-2xl rounded-br-sm border border-primary/35 bg-primary/12 px-3.5 py-2 text-sm leading-relaxed text-ink">
            <MessageBody message={message} isPending={isPending} />
          </div>
          <User size={13} className="mt-2 shrink-0 text-primary/70" />
        </div>
      </div>
    );
  }

  return (
    <div className="group flex min-w-0 items-start gap-2.5">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent/10">
        <Atom size={13} className="text-accent" />
      </span>
      <div className="min-w-0 flex-1 text-sm leading-relaxed text-ink-2">
        <MessageBody message={message} isPending={isPending} />
      </div>
      <span className={`mt-0.5 shrink-0 transition ${isPinned ? '' : 'opacity-0 group-hover:opacity-100'}`}>
        {hasContent && <PinToggle isPinned={isPinned} onToggle={onTogglePin} />}
      </span>
    </div>
  );
}

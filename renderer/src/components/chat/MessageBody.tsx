import { buildTranscriptParts } from '../../lib/transcript';
import type { Message } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';
import { AttachmentChip } from './AttachmentChip';
import { MarkdownContent } from './MarkdownContent';
import { ToolActivityCard } from './ToolActivityCard';

interface Props {
  message: Message;
  isActive?: boolean;
}

/** A message's prose and actions in the order they occurred during the turn. */
export function MessageBody({ message, isActive = false }: Props) {
  const attachments = message.attachments ?? [];
  const tools = message.meta?.tools ?? [];
  const parts = message.role === 'assistant' ? buildTranscriptParts(message.content, tools) : [];
  const hasActiveTool = tools.some(
    (activity) => activity.awaitingApproval || activity.status === 'pending' || activity.status === 'running'
  );
  const hasVisibleTurn = Boolean(message.content || tools.length);

  return (
    <>
      {message.role === 'user' ? (
        message.content && <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{message.content}</div>
      ) : (
        parts.map((part) => {
          if (part.kind === 'text') {
            return (
              <MarkdownContent
                key={part.key}
                content={part.text}
                fullContent={message.content}
                start={part.start}
                end={part.end}
              />
            );
          }

          if (part.legacy) {
            const count = part.tools.length;
            return (
              <details key={part.key} className="mt-3 border-l border-line-soft pl-3 text-ink-2">
                <summary className="cursor-pointer select-none py-1 text-xs text-ink-2 transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70">
                  {count} action{count === 1 ? '' : 's'} from this earlier turn
                </summary>
                <p className="pb-1 text-[11px] leading-relaxed text-ink-2">
                  This turn predates chronological activity, so the original positions were not recorded.
                </p>
                <div className="space-y-0.5">
                  {part.tools.map((activity, index) => (
                    <ToolActivityCard
                      key={`${activity.activityId ?? activity.callId}:${index}`}
                      activity={activity}
                      isActive={isActive}
                    />
                  ))}
                </div>
              </details>
            );
          }

          return (
            <div key={part.key} className="my-2 space-y-0.5 border-l border-line-soft pl-3">
              {part.tools.map((activity, index) => (
                <ToolActivityCard
                  key={`${activity.activityId ?? activity.callId}:${index}`}
                  activity={activity}
                  isActive={isActive}
                />
              ))}
            </div>
          );
        })
      )}

      {isActive && !hasActiveTool && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={`flex items-center gap-2 py-0.5 ${hasVisibleTurn ? 'mt-2' : ''}`}
        >
          <AtomIndicator phase="thinking" size={16} />
          <span className="shimmer-text text-xs font-medium">
            {hasVisibleTurn ? 'Thinking…' : 'Waiting for model output'}
          </span>
        </div>
      )}

      {attachments.length > 0 && (
        <div className={`flex flex-wrap gap-1.5 ${message.content || tools.length ? 'mt-2' : ''}`}>
          {attachments.map((attachment) => (
            <AttachmentChip key={attachment.id} attachment={attachment} />
          ))}
        </div>
      )}
    </>
  );
}

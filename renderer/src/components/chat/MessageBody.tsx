import { parseSegments } from '../../lib/markdown';
import type { Message } from '../../types';
import { CodeBlock } from '../CodeBlock';
import { AtomIndicator } from '../status/AtomIndicator';
import { AttachmentChip } from './AttachmentChip';
import { ToolActivityCard } from './ToolActivityCard';

interface Props {
  message: Message;
  isPending?: boolean;
}

/** A message's rendered body: any tool activity, then the thinking indicator or its text and code. */
export function MessageBody({ message, isPending = false }: Props) {
  const attachments = message.attachments ?? [];
  const tools = message.meta?.tools ?? [];

  return (
    <>
      {tools.length > 0 && (
        <div>
          {tools.map((activity) => (
            <ToolActivityCard key={activity.callId} activity={activity} />
          ))}
        </div>
      )}

      {isPending ? (
        <div className="flex items-center gap-2 py-0.5">
          <AtomIndicator phase="thinking" size={16} />
          <span className="shimmer-text text-xs font-medium">{tools.length ? 'Working' : 'Thinking'}</span>
        </div>
      ) : (
        <>
          {message.content && (
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
              {message.role === 'user'
                ? message.content
                : parseSegments(message.content).map((segment, index) =>
                    segment.kind === 'code' ? (
                      <CodeBlock key={index} code={segment.code} language={segment.language} />
                    ) : (
                      <span key={index}>{segment.text}</span>
                    )
                  )}
            </div>
          )}
          {attachments.length > 0 && (
            <div className={`flex flex-wrap gap-1.5 ${message.content ? 'mt-2' : ''}`}>
              {attachments.map((attachment) => (
                <AttachmentChip key={attachment.id} attachment={attachment} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

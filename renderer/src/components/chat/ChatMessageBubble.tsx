import { ReactNode } from 'react';
import { Pin, Sparkles, User } from 'lucide-react';
import { CodeBlock } from '../CodeBlock';
import type { Message } from '../../types';

interface Props {
  message: Message;
  isPinned: boolean;
  onTogglePin: () => void;
}

export function ChatMessageBubble({ message, isPinned, onTogglePin }: Props) {
  const isUser = message.role === 'user';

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
          {message.content && (
            <button
              type="button"
              onClick={onTogglePin}
              aria-pressed={isPinned}
              title={isPinned ? 'Unpin conversation' : 'Pin conversation'}
              className={`flex items-center gap-1 text-[11px] transition ${
                isPinned ? 'text-primary hover:text-primary-strong' : 'text-ink-3 hover:text-ink'
              }`}
            >
              <Pin size={12} />
              {isPinned ? 'Pinned' : 'Pin'}
            </button>
          )}
        </div>
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
          {isUser ? message.content : splitMarkdown(message.content)}
        </div>
      </div>
    </div>
  );
}

function splitMarkdown(content: string): ReactNode {
  const parts = content.split('```');
  const result: ReactNode[] = [];

  parts.forEach((part, index) => {
    if (index % 2 === 1) {
      const [language, ...codeLines] = part.split('\n');
      result.push(
        <CodeBlock
          key={`code-${index}`}
          code={codeLines.join('\n').trim()}
          language={language.trim() || ''}
        />
      );
      return;
    }

    result.push(<span key={`text-${index}`}>{part}</span>);
  });

  return result;
}

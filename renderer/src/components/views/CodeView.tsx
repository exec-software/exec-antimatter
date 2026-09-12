import { Braces } from 'lucide-react';
import { codeSegments } from '../../lib/markdown';
import { formatClock } from '../../lib/telemetry';
import { useFollowScroll } from '../../lib/useFollowScroll';
import type { Message } from '../../types';
import { CodeBlock } from '../CodeBlock';

interface Props {
  messages: Message[];
}

/** Code: every code block from the conversation, in order, ready to copy. */
export function CodeView({ messages }: Props) {
  const blocks = messages.flatMap((message, index) =>
    codeSegments(message.content).map((segment, blockIndex) => ({
      ...segment,
      key: `${message.id}-${blockIndex}`,
      turn: index + 1,
      role: message.role,
      time: message.meta?.createdAt ?? null,
    }))
  );
  const { scrollRef, onScroll } = useFollowScroll(blocks.length, messages);
  const languages = [...new Set(blocks.map((block) => block.language || 'text'))];

  return (
    <div ref={scrollRef} onScroll={onScroll} className="absolute inset-0 overflow-y-auto px-4 py-4">
      <div className="mx-auto w-full max-w-4xl">
        {blocks.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <Braces size={24} className="text-ink-3" />
            <p className="text-sm text-ink-2">No code yet</p>
            <p className="text-xs text-ink-3">Code blocks from this conversation collect here.</p>
          </div>
        ) : (
          <>
            <p className="text-[11px] uppercase tracking-wide text-ink-3">
              {blocks.length} code block{blocks.length === 1 ? '' : 's'} · {languages.join(', ')}
            </p>
            {blocks.map((block) => (
              <section key={block.key} className="mt-4">
                <p className="flex items-center gap-2 text-[11px] text-ink-3">
                  <span className="font-mono tabular-nums text-ink-2">#{block.turn}</span>
                  <span>{block.role === 'user' ? 'You' : 'Antimatter'}</span>
                  {block.time && <span className="font-mono tabular-nums">{formatClock(block.time)}</span>}
                  <span>
                    {block.code.split('\n').length} line{block.code.split('\n').length === 1 ? '' : 's'}
                  </span>
                </p>
                <CodeBlock code={block.code} language={block.language} />
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

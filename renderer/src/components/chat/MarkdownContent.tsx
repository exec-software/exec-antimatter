import { Children, createContext, isValidElement, memo, useContext, type ReactElement, type ReactNode } from 'react';
import Markdown, { type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { INLINE_REPORT_FENCE } from '../../../../src/api/inlineReports';
import { hasReportClosingFence, inlineReportFences } from '../../lib/markdown';
import { CodeBlock } from '../CodeBlock';
import { InlineReportCard } from './InlineReportCard';
import { useConversationUi } from './conversationUi';

interface Props {
  content: string;
  /** Keep a long, growing fragment readable without repeatedly parsing it on the UI thread. */
  plain?: boolean;
  /** Muted is for the working notes folded above an answer, which are read second if at all. */
  tone?: 'default' | 'muted';
  /** Enable structured output when rendering an assistant answer. */
  inlineReports?: boolean;
  reportStreaming?: boolean;
}

type CodeChild = ReactElement<{ className?: string; children?: ReactNode }>;

const codeFromPre = (children: ReactNode): { code: string; language: string } | null => {
  const child = Children.count(children) === 1 ? Children.only(children) : null;
  if (!isValidElement(child)) return null;

  const codeChild = child as CodeChild;
  const language = /language-([^\s]+)/.exec(codeChild.props.className ?? '')?.[1] ?? '';
  return {
    code: String(codeChild.props.children ?? '').replace(/\n$/, ''),
    language,
  };
};

const ReportSource = createContext<{ content: string; streaming?: boolean } | null>(null);

// Keep the component type stable so a later streamed sentence does not reset a sorted table.
function TranscriptCodeBlock({ children, node }: ExtraProps & { children?: ReactNode }) {
  const source = useContext(ReportSource);
  const block = codeFromPre(children);
  if (source && block?.language === INLINE_REPORT_FENCE) {
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    const closed = start !== undefined && end !== undefined && hasReportClosingFence(source.content.slice(start, end));
    return <InlineReportCard raw={block.code} closed={closed} streaming={!closed && source.streaming} />;
  }
  return block ? <CodeBlock code={block.code} language={block.language} /> : <pre>{children}</pre>;
}

/** CommonMark/GFM prose with the restrained hierarchy used by the transcript. */
export function MarkdownContent(props: Props) {
  const { importedHistory } = useConversationUi();
  const inlineReports = Boolean(props.inlineReports && props.content.includes(INLINE_REPORT_FENCE));
  return <MarkdownDocument {...props} inlineReports={inlineReports} reportStreaming={inlineReports && props.reportStreaming}
    importedHistory={Boolean(importedHistory)} />;
}

/** Long live prose can stay plain without dumping a large JSON report into the conversation. */
function renderPlain(content: string, inlineReports: boolean, streaming?: boolean): ReactNode {
  const reports = inlineReports ? inlineReportFences(content) : [];
  if (!reports.length) return <span className="whitespace-pre-wrap">{content}</span>;
  const children: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end, dataStart, dataEnd, closed } of reports) {
    if (cursor < start) children.push(<span key={`text:${cursor}`} className="whitespace-pre-wrap">{content.slice(cursor, start)}</span>);
    children.push(<InlineReportCard key={`report:${start}`} raw={content.slice(dataStart, dataEnd).replace(/\r\n/g, '\n').replace(/\n$/, '')}
      closed={closed} streaming={!closed && streaming} />);
    cursor = end;
  }
  if (cursor < content.length) children.push(<span key={`text:${cursor}`} className="whitespace-pre-wrap">{content.slice(cursor)}</span>);
  return children;
}

// Context changes can reach this child even when its message is memoized. Parse only new prose
// or a changed import policy; the policy must still suppress images when viewing imported text.
const MarkdownDocument = memo(function MarkdownDocument({ content, plain = false, tone = 'default', importedHistory, inlineReports = false, reportStreaming,
}: Props & { importedHistory: boolean }) {
  return (
    <div
      // `font-chat-surface` carries the configured reading face and size. The muted tone keeps
      // its own `text-sm`, which sits in Tailwind's utilities layer and so still wins over it:
      // a subagent's aside should stay smaller than the answer it belongs to.
      className={`font-chat-surface min-w-0 break-words ${tone === 'muted' ? 'text-sm leading-6 text-ink-2' : 'leading-7 text-ink'}`}
    >
      {plain ? renderPlain(content, inlineReports, reportStreaming) : <ReportSource.Provider value={inlineReports ? { content, streaming: reportStreaming } : null}><Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          ...(importedHistory ? { img: ({ alt }: { alt?: string }) => <span className="text-xs text-ink-3">[Imported image{alt ? `: ${alt}` : ''} · not loaded]</span> } : {}),
          p: ({ children }) => <p className="my-3 first:mt-0 last:mb-0">{children}</p>,
          h1: ({ children }) => (
            <h1 className="mb-3 mt-6 text-xl font-semibold leading-7 text-ink first:mt-0">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-2 mt-5 text-lg font-semibold leading-7 text-ink first:mt-0">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-2 mt-4 text-base font-semibold leading-6 text-ink first:mt-0">{children}</h3>
          ),
          h4: ({ children }) => (
            <h4 className="mb-1.5 mt-4 text-sm font-semibold uppercase tracking-wide text-ink first:mt-0">
              {children}
            </h4>
          ),
          ul: ({ children }) => (
            <ul className="my-3 list-disc space-y-1 pl-5 marker:text-ink-3 first:mt-0 last:mb-0">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3 list-decimal space-y-1 pl-5 marker:text-ink-3 first:mt-0 last:mb-0">{children}</ol>
          ),
          li: ({ children }) => <li className="pl-1">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 border-l-2 border-line pl-4 text-ink-2 first:mt-0 last:mb-0">
              {children}
            </blockquote>
          ),
          strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
          em: ({ children }) => <em className="text-ink">{children}</em>,
          del: ({ children }) => <del className="text-ink-3">{children}</del>,
          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-primary-strong underline decoration-primary/40 underline-offset-2 hover:decoration-primary-strong focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
            >
              {children}
            </a>
          ),
          code: ({ children, className }) => (
            <code className={`${className ?? ''} rounded bg-surface-0 px-1.5 py-0.5 font-mono text-[0.88em] text-ink`}>
              {children}
            </code>
          ),
          pre: TranscriptCodeBlock,
          hr: () => <hr className="my-5 border-line" />,
          table: ({ children }) => (
            <div className="my-4 max-w-full overflow-x-auto rounded-md border border-line-soft">
              <table className="w-full border-collapse text-left text-[13px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-surface-2 text-ink">{children}</thead>,
          th: ({ children }) => <th className="border-b border-line px-3 py-2 font-semibold">{children}</th>,
          td: ({ children }) => <td className="border-b border-line-soft px-3 py-2 align-top">{children}</td>,
          input: (props) => (
            <input {...props} disabled className="mr-1.5 translate-y-px accent-primary" aria-label="Task status" />
          ),
        }}
      >
        {content}
      </Markdown></ReportSource.Provider>}
    </div>
  );
});

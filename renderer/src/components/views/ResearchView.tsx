import { Fragment, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ClipboardCopy, Pin, Sparkles, User } from 'lucide-react';
import {
  describeTurn,
  formatClock,
  formatSeconds,
  isActiveReply,
  isAwaitingReply,
  type TurnTelemetry,
} from '../../lib/telemetry';
import { useFollowScroll } from '../../lib/useFollowScroll';
import type { Message } from '../../types';
import { MessageBody } from '../chat/MessageBody';

interface Props {
  messages: Message[];
  isStreaming: boolean;
  pinnedMessageIds: Set<string>;
}

type ColumnKey =
  | 'index'
  | 'time'
  | 'model'
  | 'ttft'
  | 'latency'
  | 'tokens'
  | 'rate'
  | 'chars'
  | 'words'
  | 'avgWord'
  | 'functionWordPct'
  | 'codeBlocks'
  | 'files';

interface Column {
  key: ColumnKey;
  label: string;
  title: string;
  width: number;
  numeric?: boolean;
  /** Draw an Excel-style data bar scaled to the column's largest value. */
  bar?: boolean;
  value: (turn: TurnTelemetry) => number | string | null;
  format: (turn: TurnTelemetry) => string;
}

interface Row {
  message: Message;
  turn: TurnTelemetry;
  pending: boolean;
  active: boolean;
}

interface SortState {
  key: ColumnKey;
  descending: boolean;
}

const DASH = '—';
const fixed = (value: number | null, digits = 0) => (value === null ? DASH : value.toFixed(digits));
const seconds = (value: number | null) => (value === null ? DASH : formatSeconds(value));

// Fixed column order, as in the Liz Observatory's research view: stacked turns line each field up
// into a vertical column you can scan across the whole conversation.
const COLUMNS: Column[] = [
  { key: 'index', label: '#', title: 'Turn', width: 44, numeric: true, value: (t) => t.index + 1, format: (t) => String(t.index + 1) },
  { key: 'time', label: 'time', title: 'When the turn started', width: 72, value: (t) => t.time, format: (t) => (t.time ? formatClock(t.time) : DASH) },
  { key: 'model', label: 'model', title: 'Model that wrote the reply', width: 104, value: (t) => t.model, format: (t) => t.model ?? DASH },
  { key: 'ttft', label: 'ttft', title: 'Time to first token', width: 54, numeric: true, value: (t) => t.ttft, format: (t) => seconds(t.ttft) },
  { key: 'latency', label: 'lat', title: 'Turn latency: request to last token', width: 58, numeric: true, bar: true, value: (t) => t.latency, format: (t) => seconds(t.latency) },
  { key: 'tokens', label: 'tok', title: 'Tokens, estimated from the stream', width: 54, numeric: true, bar: true, value: (t) => t.tokens, format: (t) => fixed(t.tokens) },
  { key: 'rate', label: 'tok/s', title: 'Generation speed', width: 56, numeric: true, bar: true, value: (t) => t.rate, format: (t) => fixed(t.rate, 1) },
  { key: 'chars', label: 'chars', title: 'Characters', width: 54, numeric: true, value: (t) => t.chars, format: (t) => String(t.chars) },
  { key: 'words', label: 'words', title: 'Words', width: 52, numeric: true, value: (t) => t.words, format: (t) => String(t.words) },
  { key: 'avgWord', label: 'avg', title: 'Average word length', width: 42, numeric: true, value: (t) => t.avgWord, format: (t) => fixed(t.avgWord, 1) },
  {
    key: 'functionWordPct',
    label: 'fn%',
    title: 'Function words as a share of all words',
    width: 44,
    numeric: true,
    value: (t) => t.functionWordPct,
    format: (t) => (t.functionWordPct === null ? DASH : `${Math.round(t.functionWordPct)}%`),
  },
  { key: 'codeBlocks', label: 'code', title: 'Code blocks', width: 42, numeric: true, value: (t) => t.codeBlocks, format: (t) => String(t.codeBlocks) },
  { key: 'files', label: 'files', title: 'Attached files', width: 40, numeric: true, value: (t) => t.files, format: (t) => String(t.files) },
];
const [INDEX_COLUMN, ...DATA_COLUMNS] = COLUMNS;
const COLUMN_COUNT = COLUMNS.length + 2; // plus the role gutter and the message column

const TSV_HEADER = [
  'turn',
  'role',
  'time',
  'source',
  'model',
  'ttft_s',
  'latency_s',
  'tokens',
  'tok_per_s',
  'chars',
  'words',
  'avg_word',
  'fn_pct',
  'code_blocks',
  'files',
  'message',
];

const tsvCell = (value: string | number | null | undefined) =>
  value === null || value === undefined ? '' : String(value).replace(/\s+/g, ' ').trim();

/** Tab-separated rows paste straight into Excel or Sheets, one cell per field. */
function toTsv(rows: Row[]) {
  const lines = rows.map(({ message, turn }) =>
    [
      turn.index + 1,
      turn.role,
      turn.time ? new Date(turn.time).toISOString() : null,
      turn.source,
      turn.model,
      turn.ttft?.toFixed(2),
      turn.latency?.toFixed(2),
      turn.tokens,
      turn.rate?.toFixed(1),
      turn.chars,
      turn.words,
      turn.avgWord?.toFixed(2),
      turn.functionWordPct?.toFixed(1),
      turn.codeBlocks,
      turn.files,
      message.content,
    ]
      .map(tsvCell)
      .join('\t')
  );
  return [TSV_HEADER.join('\t'), ...lines].join('\n');
}

/** Footer row: totals for counts, means for timings, and word-weighted averages for word stats. */
function summarize(rows: Row[]): Partial<Record<ColumnKey, string>> {
  const turns = rows.map((row) => row.turn);
  const total = (pick: (turn: TurnTelemetry) => number | null) =>
    turns.reduce((sum, turn) => sum + (pick(turn) ?? 0), 0);
  const mean = (pick: (turn: TurnTelemetry) => number | null) => {
    const values = turns.map(pick).filter((value): value is number => value !== null);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const words = total((turn) => turn.words);
  const generationSeconds = total((turn) => (turn.tokens && turn.rate ? turn.tokens / turn.rate : null));
  const ratedTokens = total((turn) => (turn.rate ? turn.tokens : null));

  return {
    ttft: seconds(mean((turn) => turn.ttft)),
    latency: seconds(mean((turn) => turn.latency)),
    tokens: String(total((turn) => turn.tokens)),
    rate: generationSeconds ? (ratedTokens / generationSeconds).toFixed(1) : DASH,
    chars: String(total((turn) => turn.chars)),
    words: String(words),
    avgWord: words ? (total((turn) => (turn.avgWord ?? 0) * turn.words) / words).toFixed(1) : DASH,
    functionWordPct: words ? `${Math.round(total((turn) => (turn.functionWordPct ?? 0) * turn.words) / words)}%` : DASH,
    codeBlocks: String(total((turn) => turn.codeBlocks)),
    files: String(total((turn) => turn.files)),
  };
}

const headerCellClass =
  'sticky top-0 z-10 border-b border-line bg-surface-2 px-2 py-1.5 text-[10px] font-medium uppercase tracking-wide text-ink-3';
const bodyCellClass = 'truncate border-b border-line-soft px-2 py-1.5';
const footerCellClass = 'sticky bottom-0 border-t border-line bg-surface-2 px-2 py-1.5 tabular-nums text-ink-2';

function HeaderCell({ column, sort, onSort }: { column: Column; sort: SortState; onSort: (key: ColumnKey) => void }) {
  const active = sort.key === column.key;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'}
      title={column.title}
      className={`${headerCellClass} ${column.numeric ? 'text-right' : 'text-left'}`}
    >
      <button
        type="button"
        onClick={() => onSort(column.key)}
        className={`inline-flex items-center gap-0.5 uppercase tracking-wide transition hover:text-ink ${active ? 'text-ink' : ''}`}
      >
        {column.label}
        {active && (sort.descending ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
      </button>
    </th>
  );
}

/**
 * Research: the Liz Observatory's spreadsheet view, expanded. One row per turn with fixed-order
 * telemetry columns, sortable headers, data bars, a totals row, expandable rows, and TSV export.
 */
export function ResearchView({ messages, isStreaming, pinnedMessageIds }: Props) {
  const [sort, setSort] = useState<SortState>({ key: 'index', descending: false });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [, setTick] = useState(0);
  const { scrollRef, onScroll } = useFollowScroll(messages.length, messages);

  // Tick while a reply is in flight so its latency and rate stay live between chunks.
  useEffect(() => {
    if (!isStreaming) return;
    const timer = window.setInterval(() => setTick((tick) => tick + 1), 250);
    return () => window.clearInterval(timer);
  }, [isStreaming]);

  const now = Date.now();
  const rows: Row[] = messages.map((message, index) => ({
    message,
    turn: describeTurn(message, index, now),
    pending: isAwaitingReply(message, index === messages.length - 1, isStreaming),
    active: isActiveReply(message, index === messages.length - 1, isStreaming),
  }));

  const sortColumn = COLUMNS.find((column) => column.key === sort.key) ?? INDEX_COLUMN;
  const sorted = [...rows].sort((a, b) => {
    const x = sortColumn.value(a.turn);
    const y = sortColumn.value(b.turn);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // empty cells sort last
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return sort.descending ? -order : order;
  });

  const maxima = new Map(
    COLUMNS.filter((column) => column.bar).map((column) => [
      column.key,
      Math.max(0, ...rows.map((row) => Number(column.value(row.turn)) || 0)),
    ])
  );
  const footer = summarize(rows);

  const toggleSort = (key: ColumnKey) =>
    setSort((prev) => (prev.key === key ? { key, descending: !prev.descending } : { key, descending: false }));

  const toggleRow = (id: string) => setExpandedId((prev) => (prev === id ? null : id));

  const copyTsv = async () => {
    try {
      await navigator.clipboard.writeText(toTsv(sorted));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  const barStyle = (column: Column, turn: TurnTelemetry) => {
    const max = maxima.get(column.key) ?? 0;
    const value = Number(column.value(turn)) || 0;
    if (!column.bar || !max || !value) return undefined;
    const percent = Math.round((value / max) * 100);
    return {
      backgroundImage: `linear-gradient(90deg, rgb(var(--color-accent) / 0.16) ${percent}%, transparent ${percent}%)`,
    };
  };

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-2 text-[11px] text-ink-3">
        <span className="font-mono tabular-nums text-ink-2">
          {rows.length} turn{rows.length === 1 ? '' : 's'}
        </span>
        <span className="hidden sm:inline">Click a header to sort · click a row to read it</span>
        <button
          type="button"
          onClick={copyTsv}
          className="ml-auto flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-ink-2 transition hover:border-primary/60 hover:text-ink"
        >
          {copied ? <Check size={12} className="text-accent" /> : <ClipboardCopy size={12} />}
          {copied ? 'Copied' : 'Copy as TSV'}
        </button>
      </div>

      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-[880px] table-fixed border-separate border-spacing-0 font-mono text-xs">
          <colgroup>
            <col style={{ width: INDEX_COLUMN.width }} />
            <col style={{ width: 26 }} />
            {DATA_COLUMNS.map((column) => (
              <col key={column.key} style={{ width: column.width }} />
            ))}
            <col />
          </colgroup>

          <thead>
            <tr>
              <HeaderCell column={INDEX_COLUMN} sort={sort} onSort={toggleSort} />
              <th scope="col" aria-label="Role" className={headerCellClass} />
              {DATA_COLUMNS.map((column) => (
                <HeaderCell key={column.key} column={column} sort={sort} onSort={toggleSort} />
              ))}
              <th scope="col" className={`${headerCellClass} text-left`}>
                message
              </th>
            </tr>
          </thead>

          <tbody>
            {sorted.map(({ message, turn, pending, active }) => {
              const expanded = expandedId === message.id;
              const isUser = turn.role === 'user';
              const rail = isUser ? 'border-l-ink-3/60' : turn.failed ? 'border-l-danger' : 'border-l-accent';
              const preview = message.content.replace(/\s+/g, ' ').trim();

              return (
                <Fragment key={message.id}>
                  <tr
                    tabIndex={0}
                    aria-expanded={expanded}
                    onClick={() => toggleRow(message.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        toggleRow(message.id);
                      }
                    }}
                    className={`cursor-pointer transition focus:outline-none focus-visible:bg-surface-2 ${
                      expanded ? 'bg-surface-2' : 'hover:bg-surface-2/60'
                    }`}
                  >
                    <td className={`${bodyCellClass} border-l-[3px] ${rail} text-right tabular-nums text-ink-3`}>
                      <span className="inline-flex items-center gap-1">
                        {pinnedMessageIds.has(message.id) && <Pin size={10} className="text-primary" />}
                        {turn.index + 1}
                      </span>
                    </td>
                    <td className={`${bodyCellClass} px-0 text-center`}>
                      {isUser ? (
                        <User size={13} className="inline text-primary" />
                      ) : (
                        <Sparkles size={13} className="inline text-accent" />
                      )}
                    </td>
                    {DATA_COLUMNS.map((column) => {
                      const text = column.format(turn);
                      return (
                        <td
                          key={column.key}
                          title={column.key === 'model' && turn.source ? `${turn.source} · ${turn.model}` : undefined}
                          style={barStyle(column, turn)}
                          className={`${bodyCellClass} tabular-nums ${column.numeric ? 'text-right' : ''} ${
                            text === DASH ? 'text-ink-3' : 'text-ink'
                          }`}
                        >
                          {text}
                        </td>
                      );
                    })}
                    <td className={`${bodyCellClass} font-sans ${turn.failed ? 'text-danger' : 'text-ink-2'}`}>
                      {pending ? (
                        <span className="shimmer-text font-medium">Thinking…</span>
                      ) : (
                        preview || (turn.files ? `${turn.files} attached file${turn.files === 1 ? '' : 's'}` : DASH)
                      )}
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="bg-surface-2/40">
                      <td colSpan={COLUMN_COUNT} className="whitespace-normal border-b border-line px-4 py-3 font-sans">
                        <MessageBody message={message} isActive={active} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>

          <tfoot>
            <tr>
              <td className={footerCellClass} />
              <td className={footerCellClass} />
              {DATA_COLUMNS.map((column) => (
                <td key={column.key} className={`${footerCellClass} ${column.numeric ? 'text-right' : ''}`}>
                  {column.key === 'model' ? <span title="Totals and averages">Σ · μ</span> : footer[column.key] ?? ''}
                </td>
              ))}
              <td className={footerCellClass} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

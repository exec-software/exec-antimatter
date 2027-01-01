import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { InlineReportTable, InlineReportValue } from '../../../../src/api/inlineReports';

type Sort = { column: number; descending: boolean };
const PAGE_SIZE = 12;
const textOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const typeOrder = { number: 0, boolean: 1, string: 2 } as const;

const displayCell = (value: InlineReportValue): string => {
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
};

function compareCells(left: InlineReportValue, right: InlineReportValue, descending: boolean): number {
  // Reversing a column should keep cells without a value below the data.
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  const rank = typeOrder[typeof left as keyof typeof typeOrder] - typeOrder[typeof right as keyof typeof typeOrder];
  const order = rank || (typeof left === 'number' && typeof right === 'number' ? left - right
    : typeof left === 'boolean' && typeof right === 'boolean' ? Number(left) - Number(right)
    : textOrder.compare(String(left), String(right)));
  return descending ? -order : order;
}

export function reportTableRows(rows: InlineReportTable['rows'], query: string, sort: Sort | null): InlineReportTable['rows'] {
  const term = query.trim().toLocaleLowerCase();
  const matching = term ? rows.filter(row => row.some(value => value !== null && (
    displayCell(value).toLocaleLowerCase().includes(term) || String(value).toLocaleLowerCase().includes(term)
  ))) : rows;
  if (!sort) return matching;
  // Array sort is stable. Take a copy so each new sort starts in the order written by the agent.
  return [...matching].sort((left, right) => compareCells(left[sort.column] ?? null, right[sort.column] ?? null, sort.descending));
}

const pagerButton = 'rounded border border-line bg-surface px-1.5 py-1 text-ink-2 hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:pointer-events-none disabled:opacity-40';

export function InlineReportTableView({ section }: { section: InlineReportTable }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort | null>(null);
  const [page, setPage] = useState(0);
  const matching = useMemo(() => reportTableRows(section.rows, query, sort), [section.rows, query, sort]);
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const start = currentPage * PAGE_SIZE;
  const visible = matching.slice(start, start + PAGE_SIZE);

  return <div className="min-w-0 max-w-full text-[13px] leading-5">
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <label className="flex min-w-0 flex-1 basis-36 items-center gap-2 rounded border border-line bg-surface px-2 text-ink-2 focus-within:border-primary/70">
        <Search size={14} className="shrink-0" aria-hidden="true" />
        <input type="search" aria-label={`Filter ${section.title}`} placeholder="Filter rows" value={query}
          onChange={(event) => { setQuery(event.target.value); setPage(0); }}
          className="w-full min-w-0 bg-transparent py-1.5 text-ink outline-none placeholder:text-ink-3" />
      </label>
      <span role="status" className="tabular-nums text-ink-3">
        {matching.length === 0 ? (section.rows.length ? 'No matching rows' : 'No rows')
          : `${start + 1}–${start + visible.length} of ${matching.length}${matching.length < section.rows.length ? ' matching' : ''} ${matching.length === 1 ? 'row' : 'rows'}`}
      </span>
      {pages > 1 && <div className="ml-auto flex items-center gap-1.5" aria-label="Table pages" role="group">
        <button type="button" className={pagerButton} disabled={currentPage === 0} aria-label="Previous page" title="Previous page"
          onClick={() => setPage(currentPage - 1)}><ChevronLeft size={14} aria-hidden="true" /></button>
        <span className="text-ink-3 tabular-nums">{currentPage + 1} / {pages}</span>
        <button type="button" className={pagerButton} disabled={currentPage >= pages - 1} aria-label="Next page" title="Next page"
          onClick={() => setPage(currentPage + 1)}><ChevronRight size={14} aria-hidden="true" /></button>
      </div>}
    </div>
    <div className="max-h-96 max-w-full overflow-auto rounded border border-line-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
      tabIndex={0} role="region" aria-label={`${section.title} table`}>
      <table className="w-full border-separate border-spacing-0 text-left">
        <caption className="sr-only">{section.title}</caption>
        <thead className="sticky top-0 z-[1] bg-surface-2">
          <tr>{section.columns.map((column, index) => {
            const selected = sort?.column === index;
            const direction = selected ? sort.descending ? 'descending' : 'ascending' : undefined;
            const Icon = direction === 'descending' ? ArrowDown : direction === 'ascending' ? ArrowUp : ArrowUpDown;
            return <th key={column.key} scope="col" aria-sort={direction} className="min-w-24 border-b border-line align-top font-medium text-ink">
              <button type="button" onClick={() => { setSort({ column: index, descending: selected && !sort.descending }); setPage(0); }}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/70">
                <span className="max-w-[28ch] break-words">{column.label}</span>
                <Icon size={13} className={`shrink-0 ${selected ? 'text-primary' : 'text-ink-3'}`} aria-hidden="true" />
              </button>
            </th>;
          })}</tr>
        </thead>
        <tbody>{visible.length === 0 ? <tr><td colSpan={section.columns.length} className="px-2.5 py-3 text-ink-3">
          {section.rows.length ? 'Try a different filter.' : 'This table is empty.'}
        </td></tr> : visible.map((row, index) => <tr key={start + index} className="even:bg-surface-2/50">
          {section.columns.map((column, columnIndex) => {
            const value = row[columnIndex] ?? null;
            return <td key={column.key} className={`max-w-[35ch] whitespace-pre-wrap break-words border-b border-line-soft px-2.5 py-1.5 align-top ${typeof value === 'number' ? 'tabular-nums' : ''}`}>
              {value === null ? <><span aria-hidden="true" className="text-ink-3">—</span><span className="sr-only">No value</span></> : displayCell(value)}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
}

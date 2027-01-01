import { memo, useId } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { INLINE_REPORT_FENCE, parseInlineReport, type InlineReportSection, type InlineReportValue } from '../../../../src/api/inlineReports';
import { CodeBlock } from '../CodeBlock';
import { InlineReportChartView } from './InlineReportChartView';
import { InlineReportTableView } from './InlineReportTableView';

function metricValue(value: InlineReportValue): string {
  return value === null ? '—' : String(value);
}

function ReportSection({ section }: { section: InlineReportSection }) {
  const heading = useId();
  return <section className="min-w-0 space-y-2" aria-labelledby={heading}>
    <h3 id={heading} className="break-words text-sm font-semibold leading-5 text-ink">{section.title}</h3>
    {section.type === 'table' && <InlineReportTableView section={section} />}
    {section.type === 'chart' && <InlineReportChartView section={section} />}
    {section.type === 'text' && <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-2">{section.body}</p>}
    {section.type === 'metrics' && <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-2">
      {section.items.map((item, index) => <div key={index} className="min-w-0 rounded-md border border-line-soft bg-surface-2 p-3">
        <dt className="break-words text-xs leading-5 text-ink-2">{item.label}</dt>
        <dd className="break-words text-lg font-semibold leading-7 tabular-nums text-ink">{metricValue(item.value)}</dd>
        {item.detail && <dd className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-ink-3">{item.detail}</dd>}
      </div>)}
    </dl>}
  </section>;
}

const ReportError = ({ raw, error }: { raw: string; error: string }) => {
  const previewLimit = 16 * 1024;
  const preview = raw.length > previewLimit ? `${raw.slice(0, previewLimit)}\n…` : raw;
  return <aside className="my-3 rounded-lg border border-line bg-surface-2 p-3 text-sm leading-5 text-ink" aria-label="Inline report could not be rendered">
    <p className="font-semibold">Inline report could not be rendered</p>
    <p className="mt-1 break-words text-xs leading-5 text-ink-2">{error}</p>
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-ink-2 hover:text-ink focus-visible:outline focus-visible:outline-primary">{raw.length > previewLimit ? 'Preview report source' : 'View report source'}</summary>
      <CodeBlock code={preview} language={INLINE_REPORT_FENCE} />
    </details>
  </aside>;
};

/** The raw block remains in the conversation. Only a validated presentation is mounted. */
export const InlineReportCard = memo(function InlineReportCard({ raw, closed, streaming }: {
  raw: string;
  closed: boolean;
  streaming?: boolean;
}) {
  const heading = useId();
  if (!closed) {
    if (!streaming) return <ReportError raw={raw} error="The report block ended before its closing fence." />;
    return <div role="status" className="my-3 flex items-center gap-2 rounded-lg border border-line-soft bg-surface-2 px-3 py-2 text-xs leading-5 text-ink-2">
      <ChartNoAxesCombined size={15} aria-hidden="true" /> Preparing inline report…
    </div>;
  }

  const parsed = parseInlineReport(raw);
  if (!parsed.ok) return <ReportError raw={raw} error={parsed.error} />;
  const { title, summary, sections } = parsed.report;
  return <article data-inline-report className="my-4 min-w-0 overflow-hidden rounded-lg border border-line bg-surface-0 text-ink" aria-labelledby={heading}>
    <header className="border-b border-line-soft bg-surface-2 px-4 py-3">
      <h2 id={heading} className="flex items-start gap-2 break-words text-base font-semibold leading-6 text-ink">
        <ChartNoAxesCombined size={17} className="mt-1 shrink-0 text-primary-strong" aria-hidden="true" />
        <span className="min-w-0">{title}</span>
      </h2>
      {summary && <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-ink-2">{summary}</p>}
    </header>
    <div className="min-w-0 space-y-4 px-4 py-4">
      {sections.map((section, index) => <ReportSection key={`${index}:${section.type}:${section.title}`} section={section} />)}
    </div>
  </article>;
});

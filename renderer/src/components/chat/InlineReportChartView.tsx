import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { InlineReportChart } from '../../../../src/api/inlineReports';
import { subscribeAppearance } from '../../appearance';
import { inlineChartLayout, nearestChartMark, type ChartMark } from './inlineReportChartLayout';

const SERIES_COLORS = [
  'rgb(var(--color-primary))', 'rgb(var(--color-info))', 'rgb(var(--color-warning))', 'rgb(var(--color-danger))',
  'rgb(var(--color-success))', 'rgb(var(--color-ink-3))', '#a66bd6', '#d85aa3',
] as const;
const SERIES_DASHES = [[], [5, 3], [2, 3], [9, 3], [7, 3, 2, 3], [2, 2], [4, 4, 2, 4], [10, 5]];
const AXIS_NUMBER = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });
const EXACT_NUMBER = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17 });
const EXACT_SCIENTIFIC = new Intl.NumberFormat(undefined, { notation: 'scientific', maximumSignificantDigits: 17 });
const ROWS_PER_PAGE = 12;

function chartColor(style: CSSStyleDeclaration, token: string): string {
  const value = style.getPropertyValue(token).trim();
  return value ? 'rgb(' + value + ')' : 'gray';
}

function seriesColor(style: CSSStyleDeclaration, index: number): string {
  const color = SERIES_COLORS[index % SERIES_COLORS.length];
  const token = /var\(([^)]+)\)/.exec(color)?.[1];
  return token ? chartColor(style, token) : color;
}

function axisLabel(value: string | number): string {
  if (typeof value === 'string') return value;
  return value !== 0 && (Math.abs(value) >= 1_000_000 || Math.abs(value) < 0.001)
    ? value.toExponential(2) : AXIS_NUMBER.format(value);
}

function exactValue(value: string | number | null): string {
  if (value === null) return '—';
  if (typeof value === 'string') return value;
  const absolute = Math.abs(value);
  return (absolute > 0 && absolute < 0.000001 ? EXACT_SCIENTIFIC : EXACT_NUMBER).format(value);
}

function drawChart(
  canvas: HTMLCanvasElement,
  kind: InlineReportChart['chart'],
  plot: ReturnType<typeof inlineChartLayout>,
  width: number,
  height: number,
  selection?: ChartMark,
): void {
  const context = canvas.getContext('2d');
  if (!context) return;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const bitmapWidth = Math.round(width * scale);
  const bitmapHeight = Math.round(height * scale);
  if (canvas.width !== bitmapWidth) canvas.width = bitmapWidth;
  if (canvas.height !== bitmapHeight) canvas.height = bitmapHeight;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  if (!plot.marks.length) return;
  const style = getComputedStyle(canvas);
  const { left, top, right, bottom, zero } = plot;
  const rule = (x1: number, y1: number, x2: number, y2: number) => {
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  };
  context.font = '11px ' + (style.fontFamily || 'system-ui, sans-serif');
  context.textBaseline = 'middle';
  context.strokeStyle = chartColor(style, '--color-line');
  context.fillStyle = chartColor(style, '--color-ink-2');
  context.textAlign = 'right';
  for (const { value, position } of plot.yTicks) {
    rule(left, position, right, position);
    context.fillText(axisLabel(value), left - 6, position, left - 8);
  }
  context.strokeStyle = chartColor(style, '--color-ink-3');
  rule(left, top, left, bottom);
  rule(left, bottom, right, bottom);
  if (zero > top && zero < bottom) rule(left, zero, right, zero);
  context.textAlign = 'center';
  const labelWidth = Math.min(104, (right - left) / Math.max(1, plot.xTicks.length) - 4);
  for (const { value, position } of plot.xTicks) {
    const x = Math.max(left + labelWidth / 2, Math.min(right - labelWidth / 2, position));
    rule(position, bottom, position, bottom + 4);
    context.fillText(axisLabel(value), x, bottom + 16, labelWidth);
  }

  context.save();
  context.beginPath();
  context.rect(left - 4, top - 4, right - left + 8, bottom - top + 8);
  context.clip();
  for (const series of plot.series) {
    const color = seriesColor(style, series.index);
    context.fillStyle = color;
    context.strokeStyle = color;
    if (kind === 'line') {
      context.beginPath();
      context.lineWidth = 2;
      context.setLineDash(SERIES_DASHES[series.index % SERIES_DASHES.length]);
      let connects = false;
      for (const mark of series.marks) {
        if (!mark) { connects = false; continue; }
        if (connects) context.lineTo(mark.left, mark.top);
        else context.moveTo(mark.left, mark.top);
        connects = true;
      }
      context.stroke();
      context.setLineDash([]);
    }
    for (const mark of series.marks) {
      if (!mark) continue;
      const { bar } = mark;
      if (bar) context.fillRect(bar.left, bar.top, bar.width, bar.height);
      else {
        context.beginPath();
        context.arc(mark.left, mark.top, kind === 'scatter' ? 3 : 2, 0, Math.PI * 2);
        context.fill();
      }
    }
  }
  if (selection) {
    context.strokeStyle = chartColor(style, '--color-surface');
    context.lineWidth = 4;
    context.beginPath();
    context.arc(selection.left, selection.top, 5, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = chartColor(style, '--color-ink');
    context.lineWidth = 1.5;
    context.stroke();
  }
  context.restore();
}

const navigationButton = 'inline-flex h-7 min-w-7 items-center justify-center rounded border border-line bg-surface px-1.5 text-xs text-ink-2 hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 disabled:opacity-40 disabled:hover:bg-surface';

function ChartData({ section }: { section: InlineReportChart }) {
  const [page, setPage] = useState(0);
  const data = useMemo(() => section.series.flatMap(series => series.points.map(point => ({ series: series.label, ...point }))), [section.series]);
  const pageCount = Math.max(1, Math.ceil(data.length / ROWS_PER_PAGE));
  const current = Math.min(page, pageCount - 1);
  return (
    <details className="text-xs text-ink-2">
      <summary className="w-fit cursor-pointer rounded px-1 py-1 font-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70">Chart data</summary>
      <div className="mt-2 max-w-full overflow-x-auto rounded-md border border-line-soft">
        <table className="w-full border-collapse text-left text-xs tabular-nums">
          <caption className="sr-only">{section.title} data</caption>
          <thead className="bg-surface-3 text-ink">
            <tr>{['Series', section.xLabel ?? 'X', section.yLabel ?? 'Y'].map((label, index) =>
              <th key={index} scope="col" className="border-b border-line px-2 py-2">{label}</th>)}</tr>
          </thead>
          <tbody>{data.slice(current * ROWS_PER_PAGE, (current + 1) * ROWS_PER_PAGE).map(({ series, x, y }, index) => (
            <tr key={index}>
              <th scope="row" className="border-b border-line-soft px-2 py-1.5 font-medium text-ink">{series}</th>
              <td className="border-b border-line-soft px-2 py-1.5">{exactValue(x)}</td>
              <td className="border-b border-line-soft px-2 py-1.5">{exactValue(y)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {pageCount > 1 && <div className="mt-2 flex items-center justify-end gap-2">
        <button type="button" className={navigationButton} aria-label="Previous page of chart data" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={14} aria-hidden="true" /></button>
        <span aria-live="polite" className="tabular-nums">Page {current + 1} of {pageCount}</span>
        <button type="button" className={navigationButton} aria-label="Next page of chart data" disabled={current + 1 === pageCount} onClick={() => setPage(current + 1)}><ChevronRight size={14} aria-hidden="true" /></button>
      </div>}
    </details>
  );
}

export function InlineReportChartView({ section }: { section: InlineReportChart }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 640, height: 224 });
  const [nearby, setNearby] = useState(false);
  const [hidden, setHidden] = useState<Set<number>>(() => new Set());
  const [point, setPoint] = useState(0);
  const plot = useMemo(() => inlineChartLayout(section, hidden, size.width, size.height), [section, hidden, size]);
  const position = Math.min(point, plot.marks.length - 1);
  const selected = plot.marks[position];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width < 64 || height < 64) return;
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { rootMargin: '160px' });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Older transcript cards keep their data and controls, with no offscreen bitmap allocation.
    if (!nearby) {
      canvas.width = 1;
      canvas.height = 1;
      return;
    }
    const repaint = () => drawChart(canvas, section.chart, plot, size.width, size.height, selected);
    repaint();
    return subscribeAppearance(repaint);
  }, [nearby, section.chart, plot, size, selected]);

  function toggleSeries(index: number): void {
    setHidden(previous => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
    setPoint(0);
  }

  function inspectPointer(event: PointerEvent<HTMLCanvasElement>): void {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const x = (event.clientX - bounds.left) * size.width / bounds.width;
    const y = (event.clientY - bounds.top) * size.height / bounds.height;
    const index = nearestChartMark(plot.marks, x, y);
    if (index >= 0) setPoint(index);
  }

  return (
    <figure aria-label={section.title + ' ' + section.chart + ' chart'} className="min-w-0 space-y-2">
      <div role="group" aria-label="Chart series" className="flex flex-wrap gap-1.5">
        {section.series.map(({ label }, index) => (
          <button
            key={index}
            type="button"
            aria-pressed={!hidden.has(index)}
            onClick={() => toggleSeries(index)}
            className="inline-flex max-w-full items-center gap-1.5 break-words rounded-md border border-line px-2 py-1 text-left text-xs leading-tight text-ink-2 hover:bg-surface-3 aria-pressed:bg-surface-3 aria-pressed:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
          >
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: SERIES_COLORS[index % SERIES_COLORS.length] }} />
            <span className="min-w-0">{label}</span>
          </button>
        ))}
      </div>
      {section.yLabel && <p className="text-xs font-medium text-ink-2">{section.yLabel}</p>}
      <div className="relative min-w-0 overflow-hidden rounded-md border border-line-soft bg-surface">
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          width={1}
          height={1}
          className="block h-56 w-full sm:h-64"
          onPointerDown={inspectPointer}
          onPointerMove={inspectPointer}
        />
        {!selected && <p className="absolute inset-0 grid place-items-center p-3 text-center text-xs text-ink-2">
          {hidden.size === section.series.length ? 'Select a series to show its values.' : 'No values in the selected series.'}
        </p>}
      </div>
      {section.xLabel && <p className="text-center text-xs font-medium text-ink-2">{section.xLabel}</p>}
      {selected && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
        <output aria-live="polite" className="min-w-0 break-words tabular-nums">
          <span className="font-medium text-ink">{section.series[selected.series].label}</span>
          {' · '}{section.xLabel ?? 'X'} {exactValue(selected.x)}
          {' · '}{section.yLabel ?? 'Y'} {exactValue(selected.y)}
        </output>
        <div role="group" aria-label="Inspect chart points" className="flex shrink-0 items-center gap-1.5 tabular-nums">
          <button type="button" className={navigationButton} aria-label="Previous chart point" disabled={position === 0} onClick={() => setPoint(position - 1)}><ChevronLeft size={14} aria-hidden="true" /></button>
          <span>{position + 1} / {plot.marks.length}</span>
          <button type="button" className={navigationButton} aria-label="Next chart point" disabled={position + 1 === plot.marks.length} onClick={() => setPoint(position + 1)}><ChevronRight size={14} aria-hidden="true" /></button>
        </div>
      </div>}
      <ChartData section={section} />
    </figure>
  );
}

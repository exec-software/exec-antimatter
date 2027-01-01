export const INLINE_REPORT_FENCE = 'antimatter-report';

export const INLINE_REPORT_LIMITS = {
  bytes: 128 * 1024,
  sections: 12,
  columns: 16,
  rows: 500,
  series: 8,
  pointsPerSeries: 250,
  metrics: 12,
  labelChars: 160,
  cellChars: 2_048,
  proseChars: 4_096,
  numberMagnitude: 1e15,
} as const;

export type InlineReportValue = string | number | boolean | null;

export interface InlineReportTable {
  type: 'table';
  title: string;
  columns: { key: string; label: string }[];
  rows: InlineReportValue[][];
}

export interface InlineReportChart {
  type: 'chart';
  title: string;
  chart: 'line' | 'bar' | 'scatter';
  xLabel?: string;
  yLabel?: string;
  series: { label: string; points: { x: string | number; y: number | null }[] }[];
}

export interface InlineReportMetrics {
  type: 'metrics';
  title: string;
  items: { label: string; value: InlineReportValue; detail?: string }[];
}

export interface InlineReportText {
  type: 'text';
  title: string;
  body: string;
}

export type InlineReportSection = InlineReportTable | InlineReportChart | InlineReportMetrics | InlineReportText;

export interface InlineReport {
  version: 1;
  title: string;
  summary?: string;
  sections: InlineReportSection[];
}

export type InlineReportResult = { ok: true; report: InlineReport } | { ok: false; error: string };

const limits = INLINE_REPORT_LIMITS;
const encoder = new TextEncoder();

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} must be an object.`);
  return value as Record<string, unknown>;
}

function array(value: unknown, path: string, max: number, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new Error(`${path} must be an array with ${min}–${max} entries.`);
  }
  return value;
}

function label(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length > limits.labelChars || !value.trim() || /[\u0000-\u001f]/.test(value)) {
    throw new Error(`${path} must be a single line of 1–${limits.labelChars} characters.`);
  }
  return value.trim();
}

function optionalLabel(value: unknown, path: string): string | undefined {
  return value === undefined ? undefined : label(value, path);
}

function prose(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length > limits.proseChars || !value.trim()) {
    throw new Error(`${path} must contain 1–${limits.proseChars} characters of text.`);
  }
  return value;
}

function number(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limits.numberMagnitude) {
    throw new Error(`${path} must be a finite number between −1e15 and 1e15.`);
  }
  return value;
}

function cell(value: unknown, path: string): InlineReportValue {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return number(value, path);
  if (typeof value === 'string' && value.length <= limits.cellChars) return value;
  throw new Error(`${path} must be a number, boolean, null, or text up to ${limits.cellChars} characters.`);
}

function table(section: Record<string, unknown>, title: string, path: string): InlineReportTable {
  const columns = array(section.columns, `${path}.columns`, limits.columns).map((value, index) => {
    const columnPath = `${path}.columns[${index}]`;
    const column = object(value, columnPath);
    return { key: label(column.key, `${columnPath}.key`), label: label(column.label, `${columnPath}.label`) };
  });
  if (new Set(columns.map(({ key }) => key)).size !== columns.length) throw new Error(`${path}.columns must have distinct keys.`);
  const rows = array(section.rows, `${path}.rows`, limits.rows, 0).map((row, index) => {
    const rowPath = `${path}.rows[${index}]`;
    if (!Array.isArray(row) || row.length !== columns.length) {
      throw new Error(`${rowPath} must have one cell per column (${columns.length}).`);
    }
    return row.map((value, column) => cell(value, `${rowPath}[${column}]`));
  });
  return { type: 'table', title, columns, rows };
}

function chart(section: Record<string, unknown>, title: string, path: string): InlineReportChart {
  const chart = section.chart;
  if (chart !== 'line' && chart !== 'bar' && chart !== 'scatter') {
    throw new Error(`${path}.chart must be "line", "bar", or "scatter".`);
  }
  let xType: 'string' | 'number' | undefined = chart === 'scatter' ? 'number' : undefined;
  const series = array(section.series, `${path}.series`, limits.series).map((value, seriesIndex) => {
    const seriesPath = `${path}.series[${seriesIndex}]`;
    const data = object(value, seriesPath);
    const points = array(data.points, `${seriesPath}.points`, limits.pointsPerSeries).map((value, pointIndex) => {
      const pointPath = `${seriesPath}.points[${pointIndex}]`;
      const point = object(value, pointPath);
      const x = typeof point.x === 'string' ? label(point.x, `${pointPath}.x`) : number(point.x, `${pointPath}.x`);
      const type = typeof x === 'string' ? 'string' : 'number';
      if (xType && xType !== type) {
        throw new Error(chart === 'scatter' ? `${pointPath}.x must be numeric for scatter plots.`
          : `${path} must use labels or numbers consistently across the x axis.`);
      }
      xType = type;
      return { x, y: point.y === null ? null : number(point.y, `${pointPath}.y`) };
    });
    if (chart === 'bar' && new Set(points.map(({ x }) => x)).size !== points.length) {
      throw new Error(`${seriesPath}.points must have distinct x values for bar charts.`);
    }
    return { label: label(data.label, `${seriesPath}.label`), points };
  });
  if (new Set(series.map(({ label }) => label)).size !== series.length) {
    throw new Error(`${path}.series must have distinct labels.`);
  }
  const xLabel = optionalLabel(section.xLabel, `${path}.xLabel`);
  const yLabel = optionalLabel(section.yLabel, `${path}.yLabel`);
  return { type: 'chart', title, chart, series, ...(xLabel === undefined ? {} : { xLabel }), ...(yLabel === undefined ? {} : { yLabel }) };
}

function section(value: unknown, path: string): InlineReportSection {
  const data = object(value, path);
  const title = label(data.title, `${path}.title`);
  switch (data.type) {
    case 'table': return table(data, title, path);
    case 'chart': return chart(data, title, path);
    case 'text': return { type: 'text', title, body: prose(data.body, `${path}.body`) };
    case 'metrics': {
      const items = array(data.items, `${path}.items`, limits.metrics).map((value, index) => {
        const itemPath = `${path}.items[${index}]`;
        const item = object(value, itemPath);
        const detail = item.detail === undefined ? undefined : prose(item.detail, `${itemPath}.detail`);
        return { label: label(item.label, `${itemPath}.label`), value: cell(item.value, `${itemPath}.value`),
          ...(detail === undefined ? {} : { detail }) };
      });
      return { type: 'metrics', title, items };
    }
    default: throw new Error(`${path}.type must be "table", "chart", "metrics", or "text".`);
  }
}

/** Validate a bounded JSON document and pass only display data to transcript components. */
export function parseInlineReport(raw: string): InlineReportResult {
  if (raw.length > limits.bytes || encoder.encode(raw).byteLength > limits.bytes) {
    return { ok: false, error: `Reports can contain up to ${limits.bytes / 1024} KiB of JSON. Split larger reports into several blocks.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'Use valid JSON inside the report block.' };
  }
  try {
    const data = object(parsed, 'Report');
    if (data.version !== 1) throw new Error('Report.version must be 1.');
    const title = label(data.title, 'Report.title');
    const summary = data.summary === undefined ? undefined : prose(data.summary, 'Report.summary');
    const sections = array(data.sections, 'Report.sections', limits.sections)
      .map((value, index) => section(value, `Report.sections[${index}]`));
    return { ok: true, report: { version: 1, title, sections, ...(summary === undefined ? {} : { summary }) } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The report format is invalid.' };
  }
}

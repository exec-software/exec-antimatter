import assert from 'node:assert/strict';
import test from 'node:test';
import { INLINE_REPORT_LIMITS as limits, parseInlineReport } from '../src/api/inlineReports';

const report = (...sections: unknown[]) => JSON.stringify({ version: 1, title: 'Run report', sections });
const table = {
  type: 'table', title: 'Runs', columns: [{ key: 'run', label: 'Run' }, { key: 'score', label: 'Score' }],
  rows: [['A', 14], ['B', null]],
};
const chart = {
  type: 'chart', title: 'Scores', chart: 'line', xLabel: 'Run', yLabel: 'Score',
  series: [{ label: 'Recorded', points: [{ x: 'A', y: 14 }, { x: 'B', y: null }] }],
};

const error = (raw: string): string => {
  const result = parseInlineReport(raw);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error('Expected an invalid report');
  return result.error;
};

test('a report can combine data, charts, metrics and explanatory text', () => {
  const metrics = { type: 'metrics', title: 'Summary', items: [{ label: 'Best', value: 14, detail: 'points' }] };
  const text = { type: 'text', title: 'Method', body: 'Same inputs for both runs.' };
  const sections = [table, chart, metrics, text];
  assert.deepEqual(parseInlineReport(report(...sections)), {
    ok: true, report: { version: 1, title: 'Run report', sections },
  });
});

test('the parser keeps only recognized data fields and preserves inert text', () => {
  const raw = '{"version":1,"title":"Raw input","__proto__":{"polluted":true},"onLoad":"execute",' +
    '"sections":[{"type":"text","title":"Log","body":"<img src=x onerror=alert(1)>","html":"<script>"}]}';
  assert.deepEqual(parseInlineReport(raw), { ok: true, report: { version: 1, title: 'Raw input',
    sections: [{ type: 'text', title: 'Log', body: '<img src=x onerror=alert(1)>' }] } });
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
});

test('malformed, unsupported and oversized payloads yield readable errors', () => {
  assert.match(error('{broken'), /valid JSON/);
  assert.match(error('{"version":2}'), /version must be 1/);
  assert.match(error('界'.repeat(48_000)), /128 KiB/);
  assert.match(error('z'.repeat(limits.bytes + 1)), /128 KiB/);
  assert.match(error(report()), /sections/);
  assert.match(error(report(...Array.from({ length: limits.sections + 1 }, () => ({ type: 'text', title: 'Section', body: 'Log' })))), /sections/);
});

test('tables validate width, distinct keys, scalar cells, and row count', () => {
  assert.match(error(report({ ...table, rows: [['A']] })), /one cell per column/);
  assert.match(error(report({ ...table, columns: [table.columns[0], table.columns[0]] })), /distinct keys/);
  assert.match(error(report({ ...table, rows: [['A', { number: 14 }]] })), /number, boolean, null, or text/);
  assert.match(error(report({ ...table, rows: Array.from({ length: limits.rows + 1 }, () => ['A', 14]) })), /0–500/);
  assert.match(error(report({ ...table, rows: [['A', 'x'.repeat(limits.cellChars + 1)]] })), /2048/);
});

test('charts validate axis types, finite values, and grouping', () => {
  assert.match(error(report({ ...chart, chart: 'scatter' })), /numeric for scatter/);
  assert.match(error(report({ ...chart, series: [...chart.series, { label: 'New', points: [{ x: 1, y: 1 }] }] })), /consistently/);
  assert.match(error(report({ ...chart, chart: 'bar', series: [{ label: 'Same', points: [{ x: 'A', y: 1 }, { x: 'A', y: 2 }] }] })), /distinct x values/);
  assert.match(error(report({ ...chart, series: [chart.series[0], chart.series[0]] })), /distinct labels/);
  const tooMany = Array.from({ length: limits.pointsPerSeries + 1 }, (_, x) => ({ x, y: 1 }));
  assert.match(error(report({ ...chart, series: [{ label: 'Too many', points: tooMany }] })), /1–250/);
  assert.match(error(report({ ...chart, series: [{ label: 'Bad', points: [{ x: 'A', y: 1e16 }] }] })), /finite number/);
  const nonFinite = report({ ...chart, series: [{ label: 'Bad', points: [{ x: 'A', y: 0 }] }] }).replace('"y":0', '"y":1e999');
  assert.match(error(nonFinite), /finite number/);
});

test('numeric scatter and empty result tables remain valid', () => {
  const scatter = { ...chart, chart: 'scatter', series: [{ label: 'Samples', points: [{ x: 1, y: -2 }, { x: 1, y: 4 }] }] };
  assert.equal(parseInlineReport(report(scatter, { ...table, rows: [] })).ok, true);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InlineReportChartView } from '../renderer/src/components/chat/InlineReportChartView';
import { chartDomain, inlineChartLayout, nearestChartMark } from '../renderer/src/components/chat/inlineReportChartLayout';
import type { InlineReportChart } from '../src/api/inlineReports';

function section(chart: InlineReportChart['chart'], series: InlineReportChart['series']): InlineReportChart {
  return { type: 'chart', title: 'Measured results', chart, series };
}

test('scatter x positions preserve scale and line charts keep null gaps', () => {
  const data = [{ label: 'Sample', points: [{ x: 1, y: 2 }, { x: 2, y: null }, { x: 6, y: 5 }, { x: 11, y: 7 }] }];
  const scatter = inlineChartLayout(section('scatter', data), new Set(), 640, 224);
  assert.equal(scatter.marks.length, 3);
  assert.equal(scatter.marks[1].left, (scatter.marks[0].left + scatter.marks[2].left) / 2);
  const line = inlineChartLayout(section('line', data), new Set(), 640, 224);
  assert.deepEqual(line.series[0].marks.map(mark => mark?.y ?? null), [2, null, 5, 7]);
});

test('grouped bars show signed values on either side of zero and hidden series are removed', () => {
  const data = [
    { label: 'Earlier', points: [{ x: 'March', y: -5 }, { x: 'April', y: 0 }] },
    { label: 'Later', points: [{ x: 'March', y: 10 }, { x: 'April', y: null }] },
  ];
  const plot = inlineChartLayout(section('bar', data), new Set(), 640, 224);
  const [negative, zero, positive] = plot.marks;
  assert.equal(negative.bar?.top, plot.zero);
  assert.equal(zero.bar?.height, 1);
  assert.equal(positive.bar?.top, positive.top);
  assert.ok(negative.left < positive.left);
  assert.equal(nearestChartMark(plot.marks, positive.left, plot.zero - 2), 2);
  const onlyLater = inlineChartLayout(section('bar', data), new Set([0]), 320, 224);
  assert.deepEqual(onlyLater.marks.map(mark => mark.y), [10]);
  assert.equal(onlyLater.zero, onlyLater.bottom);
  assert.equal(nearestChartMark(onlyLater.marks, 0, 0), -1);
});

test('equal, empty and very small domains stay finite and drawable', () => {
  assert.deepEqual(chartDomain([]), [0, 1]);
  for (const value of [0, 5, -5, Number.MIN_VALUE, -Number.MIN_VALUE]) {
    const [minimum, maximum] = chartDomain([value], true);
    assert.ok(maximum > minimum);
    const plot = inlineChartLayout(section('line', [{ label: 'Constant', points: [{ x: value, y: value }] }]), new Set(), 320, 224);
    assert.ok(Number.isFinite(plot.marks[0].left));
    assert.ok(Number.isFinite(plot.marks[0].top));
  }
});

test('charts provide keyboard controls and a plain exact-value table', () => {
  const report = section('bar', [{ label: '<b>Run</b>', points: [{ x: 'Tuesday', y: -3 }, { x: 'Wednesday', y: null }] }]);
  const html = renderToStaticMarkup(createElement(InlineReportChartView, { section: report }));
  assert.match(html, /aria-label="Chart series"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /Previous chart point/);
  assert.match(html, /Next chart point/);
  assert.match(html, /<caption[^>]*>Measured results data/);
  assert.match(html, /Tuesday/);
  assert.match(html, /Wednesday/);
  assert.match(html, /&lt;b&gt;Run&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>Run/);
});

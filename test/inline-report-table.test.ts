import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { InlineReportTable } from '../src/api/inlineReports';
import { InlineReportTableView, reportTableRows } from '../renderer/src/components/chat/InlineReportTableView';

const rows: InlineReportTable['rows'] = [['first ten', 10], ['missing', null], ['Two', 2], ['second ten', 10], ['-2', -2]];

test('report tables sort numbers by value, retain ties, and keep missing cells last', () => {
  assert.deepEqual(reportTableRows(rows, '', { column: 1, descending: false }).map(row => row[0]),
    ['-2', 'Two', 'first ten', 'second ten', 'missing']);
  assert.deepEqual(reportTableRows(rows, '', { column: 1, descending: true }).map(row => row[0]),
    ['first ten', 'second ten', 'Two', '-2', 'missing']);
  assert.deepEqual(rows.map(row => row[0]), ['first ten', 'missing', 'Two', 'second ten', '-2']);
});

test('report tables filter case-insensitively and match boolean labels and values', () => {
  const mixed: InlineReportTable['rows'] = [['One', false], ['Two', true], ['YES', null], ['Three', true]];
  assert.deepEqual(reportTableRows(mixed, ' tWo ', null), [['Two', true]]);
  assert.deepEqual(reportTableRows(mixed, 'yes', { column: 0, descending: false }), [['Three', true], ['Two', true], ['YES', null]]);
  assert.deepEqual(reportTableRows(mixed, 'false', null), [['One', false]]);
  assert.deepEqual(reportTableRows(mixed, 'null', null), []);
});

test('report tables use semantic cells, escape model text, and show one page at a time', () => {
  const section: InlineReportTable = {
    type: 'table', title: 'Measurements', columns: [{ key: 'name', label: 'Name' }],
    rows: [['<img src="https://example.test/pixel">'], [null], ...Array.from({ length: 13 }, (_, index) => [`measurement ${index}`])],
  };
  const html = renderToStaticMarkup(createElement(InlineReportTableView, { section }));
  assert.match(html, /<caption[^>]*>Measurements<\/caption>/);
  assert.match(html, /<th scope="col"/);
  assert.match(html, /aria-label="Filter Measurements"/);
  assert.match(html, /aria-label="Next page"/);
  assert.match(html, /1–12 of 15 rows/);
  assert.match(html, /&lt;img src=&quot;https:\/\/example\.test\/pixel&quot;&gt;/);
  assert.match(html, /No value/);
  assert.doesNotMatch(html, /<img|measurement 12/);
});

# Inline transcript reports

Ask Antimatter to chart measured results, compare runs in a sortable table, or
summarize an investigation with key metrics and evidence. Reports appear beside
ordinary prose in the desktop transcript and travel with the saved message.
Filter table rows or sort by a column heading. Click a chart series to toggle
it, inspect individual points, or expand **Chart data** to read the values.

## Author a report

Put one JSON object inside a closed `antimatter-report` code fence in the
assistant reply. The top-level fields are `version` (currently `1`), `title`,
an optional `summary`, and `sections`. Each section has a `type` and `title`.

```antimatter-report
{
  "version": 1,
  "title": "Example build timings",
  "summary": "Three sample warm runs after a cache change.",
  "sections": [
    {
      "type": "metrics",
      "title": "Summary",
      "items": [{"label":"Median after","value":11.2,"detail":"seconds, three runs"}]
    },
    {
      "type": "table",
      "title": "Run log",
      "columns": [{"key":"run","label":"Run"},{"key":"seconds","label":"Seconds"}],
      "rows": [[1,11.8],[2,11.2],[3,10.9]]
    },
    {
      "type": "chart",
      "title": "Warm build time",
      "chart": "line",
      "xLabel": "Run",
      "yLabel": "Seconds",
      "series": [
        {"label":"Before","points":[{"x":1,"y":15.3},{"x":2,"y":15.0},{"x":3,"y":15.2}]},
        {"label":"After","points":[{"x":1,"y":11.8},{"x":2,"y":11.2},{"x":3,"y":10.9}]}
      ]
    },
    {
      "type": "text",
      "title": "Method",
      "body": "Use the same input and runner for each comparison."
    }
  ]
}
```

- **Tables.** Give each column a unique `key` and a display `label`. Cells use strings, numbers, booleans, or `null`. Match each row to the column order. Use `null` for missing values.
- **Charts.** Use `line`, `bar`, or `scatter`. Scatter plots require numeric x values. Line and bar charts can use numbers or category labels. Pick one x type per chart. Each bar series uses a single point per category. Series labels are unique. Use `null` for a missing measurement and include units in `yLabel` when known.
- **Reports.** Combine sections in reading order. Metrics repeat the table cell value types and accept an optional `detail`. A text section uses a plain-text `body` for methods, findings, or caveats.

Reports use data already in the reply. Each block is limited to 128 KiB and 12
sections. Tables allow 16 columns and 500 rows. Charts allow 8 series with up to
250 points each. Summarize or split large results across blocks. Keep the key
finding in prose for readers using clients that display the source fence.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ABLATION_METRIC_IDS,
  ABLATION_METRIC_SPECS,
  ABLATION_REPORT_BYTES,
  ABLATION_REPORT_CHARS,
  EXAMPLE_ABLATION_PAIR,
  HERETIC_CONTRIBUTORS_URL,
  HERETIC_LICENCE_NAME,
  HERETIC_LICENCE_URL,
  HERETIC_MEMORIAL,
  HERETIC_UPSTREAM_URL,
  ablationMetricSpec,
  ablationSettingsEntries,
  compareAblationReports,
  formatAblationDelta,
  formatAblationNumber,
  parseAblationReport,
  validateAblationReport,
  type AblationReport,
} from '../src/api/ablationStudio';
import { BUILT_IN_UNIVERSES } from '../src/api/universeCatalog';
import { normalizeManifest } from '../src/api/universes';

/** A copy of one side of the example pair, mutated then re-validated like a real import. */
const variant = (
  mutate: (draft: Record<string, unknown>) => void,
  slot: 'baseline' | 'candidate' = 'candidate'
): AblationReport => {
  const draft = JSON.parse(JSON.stringify(EXAMPLE_ABLATION_PAIR[slot].report)) as Record<string, unknown>;
  mutate(draft);
  return validateAblationReport(draft);
};

const settingsOf = (draft: Record<string, unknown>): Record<string, unknown> =>
  draft.settings as Record<string, unknown>;

// --------------------------------------------------------------------------- the catalogue

test('Heretic Ablation Studio is a built-in universe that opens without a licence', () => {
  const manifest = BUILT_IN_UNIVERSES.find((entry) => entry.id === 'heretic-ablation');
  assert.ok(manifest, 'the studio must be in the catalogue to appear in the switcher');
  assert.equal(manifest.name, 'Heretic Ablation Studio');
  assert.equal(manifest.page, null, 'a page-backed studio would never render its workbench');
  assert.equal(manifest.entitlement, 'included');
  assert.equal(manifest.icon, 'FlaskConical');
  assert.equal(manifest.generators.length, 0, 'the studio offers no generators: it evaluates, it does not run');
  assert.deepEqual(
    manifest.panels.map((panel) => [panel.id, panel.region]),
    [['studio', 'main']]
  );
  assert.deepEqual(normalizeManifest(JSON.parse(JSON.stringify(manifest))), manifest);
});

// ------------------------------------------------------------------------------- parsing

test('the bundled example pair is a pair of valid reports', () => {
  for (const loaded of [EXAMPLE_ABLATION_PAIR.baseline, EXAMPLE_ABLATION_PAIR.candidate]) {
    const reparsed = parseAblationReport(JSON.stringify(loaded.report, null, 2));
    assert.deepEqual(reparsed, loaded.report, 'the example must survive a file round trip');
    assert.equal(loaded.provenance.origin, 'example');
    assert.equal(loaded.provenance.sha256, null, 'a bundled example was never read from disk');
    assert.ok(loaded.provenance.byteSize > 0);
  }
});

test('a UTF-8 BOM and pretty printing do not make a good report malformed', () => {
  const text = `﻿${JSON.stringify(EXAMPLE_ABLATION_PAIR.baseline.report, null, 2)}`;
  assert.deepEqual(parseAblationReport(text), EXAMPLE_ABLATION_PAIR.baseline.report);
});

test('reports this studio does not read are refused with sentences a person can act on', () => {
  assert.throws(() => parseAblationReport(''), /empty/);
  assert.throws(() => parseAblationReport('{not json'), /valid JSON/);
  assert.throws(() => parseAblationReport('[]'), /JSON object/);
  assert.throws(() => parseAblationReport('x'.repeat(ABLATION_REPORT_CHARS + 1)), /larger than/);
  assert.throws(
    () => validateAblationReport({ kind: 'someone-elses-report', version: 1 }),
    /not an ablation evaluation report/
  );
  assert.throws(
    () => validateAblationReport({ ...EXAMPLE_ABLATION_PAIR.baseline.report, version: 2 }),
    /version 2.*version 1/
  );
  assert.throws(
    () => validateAblationReport({ ...EXAMPLE_ABLATION_PAIR.baseline.report, version: '1' }),
    /version/
  );
});

test('a report missing a metric is refused rather than compared partly', () => {
  for (const id of ABLATION_METRIC_IDS) {
    const draft = JSON.parse(JSON.stringify(EXAMPLE_ABLATION_PAIR.baseline.report)) as Record<string, unknown>;
    delete (draft.metrics as Record<string, unknown>)[id];
    assert.throws(
      () => validateAblationReport(draft),
      new RegExp(ablationMetricSpec(id).label),
      `a report without ${id} must name what is missing`
    );
  }
});

test('malformed values are named, not silently repaired', () => {
  assert.throws(
    () =>
      variant((draft) => {
        settingsOf(draft).sampleCount = 0;
      }),
    /sampleCount/
  );
  assert.throws(
    () =>
      variant((draft) => {
        (draft.metrics as Record<string, Record<string, unknown>>).latency.value = Number.NaN;
      }),
    /latency value/
  );
  assert.throws(
    () =>
      variant((draft) => {
        (draft.metrics as Record<string, Record<string, unknown>>).latency.unit = '';
      }),
    /latency unit/
  );
  assert.throws(
    () =>
      variant((draft) => {
        (settingsOf(draft).extra as Record<string, unknown>)['not-a-dotted-name'] = 'x';
      }),
    /is not a setting name such as/
  );
  assert.throws(
    () =>
      variant((draft) => {
        draft.reportId = '';
      }),
    /reportId/
  );
});

test('an oversized report is refused before it is parsed', () => {
  // The bound is expressed in bytes for the file reader and characters here, so the two
  // checks cannot drift: a report past either one is the same report too large.
  assert.ok(ABLATION_REPORT_CHARS <= ABLATION_REPORT_BYTES);
  const huge = `{"kind":"ablation-eval-report","pad":"${'x'.repeat(ABLATION_REPORT_CHARS)}"}`;
  assert.throws(() => parseAblationReport(huge), /larger than/);
});

// ---------------------------------------------------------------------------- comparison

test('the example pair compares cleanly on every metric', () => {
  const comparison = compareAblationReports(
    EXAMPLE_ABLATION_PAIR.baseline.report,
    EXAMPLE_ABLATION_PAIR.candidate.report
  );
  assert.equal(comparison.comparableCount, ABLATION_METRIC_SPECS.length);
  assert.match(comparison.summary, /All 6 metrics are comparable/);
  for (const entry of comparison.metrics) {
    assert.notEqual(entry.delta, null, `${entry.spec.id} should have a delta`);
    assert.equal(entry.blockedBy, null);
  }
  const accuracy = comparison.metrics.find((entry) => entry.spec.id === 'taskAccuracy')!;
  assert.ok(Math.abs((accuracy.delta ?? 0) - (0.8398 - 0.8412)) < 1e-12, 'delta is candidate minus baseline');
  const length = comparison.metrics.find((entry) => entry.spec.id === 'responseLength')!;
  assert.ok((length.delta ?? 0) < 0, 'the terse candidate answers are shorter');
  assert.deepEqual(comparison.differences, []);
  assert.deepEqual(comparison.missing, []);
});

test('a delta is withheld, with a reason, when the reports disagree on a setting it depends on', () => {
  const candidate = variant((draft) => {
    settingsOf(draft).scorerVersion = 'scorers-1.5.0';
  });
  const comparison = compareAblationReports(EXAMPLE_ABLATION_PAIR.baseline.report, candidate);
  const byId = Object.fromEntries(comparison.metrics.map((entry) => [entry.spec.id, entry]));
  // Accuracy and repetition are produced by the scorer, so they lose their deltas…
  assert.equal(byId.taskAccuracy.delta, null);
  assert.match(byId.taskAccuracy.blockedBy ?? '', /scorerVersion differs \(scorers-1\.4\.0 vs scorers-1\.5\.0\)/);
  assert.equal(byId.repetitionRate.delta, null);
  // …while speed never depended on it, and still compares.
  assert.notEqual(byId.latency.delta, null);
  assert.notEqual(byId.throughput.delta, null);
  assert.equal(comparison.comparableCount, 4);
  assert.match(comparison.summary, /Deltas are shown for 4 of 6 metrics/);
  assert.deepEqual(
    comparison.differences.map((entry) => entry.key),
    ['scorerVersion']
  );
});

test('units are part of comparability: ms against seconds is no delta', () => {
  const candidate = variant((draft) => {
    (draft.metrics as Record<string, Record<string, unknown>>).latency.unit = 's';
  });
  const comparison = compareAblationReports(EXAMPLE_ABLATION_PAIR.baseline.report, candidate);
  const latency = comparison.metrics.find((entry) => entry.spec.id === 'latency')!;
  assert.equal(latency.delta, null);
  assert.match(latency.blockedBy ?? '', /units differ \(ms vs s\)/);
  // The rest of the pair still compares; one bad unit does not sink the screen.
  assert.equal(comparison.comparableCount, ABLATION_METRIC_SPECS.length - 1);
});

test('a setting one report never recorded blocks only the metrics that need it', () => {
  const candidate = variant((draft) => {
    delete (settingsOf(draft).extra as Record<string, unknown>)['hardware'];
  });
  const comparison = compareAblationReports(EXAMPLE_ABLATION_PAIR.baseline.report, candidate);
  const byId = Object.fromEntries(comparison.metrics.map((entry) => [entry.spec.id, entry]));
  assert.equal(byId.latency.delta, null);
  assert.match(byId.latency.blockedBy ?? '', /hardware missing from the candidate report/);
  assert.equal(byId.throughput.delta, null);
  // Accuracy never asked about hardware, so it keeps its delta: the block is per metric,
  // not a blanket refusal because one shared setting went missing.
  assert.notEqual(byId.taskAccuracy.delta, null);
  assert.deepEqual(
    comparison.missing.map((entry) => entry.key),
    ['hardware']
  );
});

test('a setting neither report records is named as such', () => {
  const strip = (report: AblationReport): AblationReport => {
    const draft = JSON.parse(JSON.stringify(report)) as Record<string, unknown>;
    delete (settingsOf(draft).extra as Record<string, unknown>)['generation.temperature'];
    return validateAblationReport(draft);
  };
  const comparison = compareAblationReports(
    strip(EXAMPLE_ABLATION_PAIR.baseline.report),
    strip(EXAMPLE_ABLATION_PAIR.candidate.report)
  );
  const accuracy = comparison.metrics.find((entry) => entry.spec.id === 'taskAccuracy')!;
  assert.equal(accuracy.delta, null);
  assert.match(accuracy.blockedBy ?? '', /neither report records generation\.temperature/);
  // Latency never asked for temperature, so it still compares — the blocked metric list is
  // per metric, not a blanket refusal because one shared setting went missing.
  const latency = comparison.metrics.find((entry) => entry.spec.id === 'latency')!;
  assert.notEqual(latency.delta, null);
});

test('sample count is a shared setting for quality metrics but not for speed', () => {
  const candidate = variant((draft) => {
    settingsOf(draft).sampleCount = 256;
  });
  const comparison = compareAblationReports(EXAMPLE_ABLATION_PAIR.baseline.report, candidate);
  const byId = Object.fromEntries(comparison.metrics.map((entry) => [entry.spec.id, entry]));
  assert.equal(byId.taskAccuracy.delta, null);
  assert.equal(byId.klDivergence.delta, null);
  assert.match(byId.taskAccuracy.blockedBy ?? '', /sampleCount differs \(512 vs 256\)/);
  assert.notEqual(byId.latency.delta, null, 'per-sample speed does not depend on how many samples were scored');
  assert.ok(comparison.comparableCount > 0 && comparison.comparableCount < ABLATION_METRIC_SPECS.length);
});

test('reports that share no required setting explain themselves instead of showing nothing', () => {
  const candidate = variant((draft) => {
    const settings = settingsOf(draft);
    settings.datasetRevision = 'a-different-eval-set';
    settings.sampleCount = 64;
    settings.scorerVersion = 'scorers-2.0.0';
    const extra = settings.extra as Record<string, unknown>;
    extra.hardware = 'a-different-gpu';
    extra.referenceModel = 'a/different-reference';
    extra['generation.maxTokens'] = '128';
    extra['generation.temperature'] = '0';
  });
  const comparison = compareAblationReports(EXAMPLE_ABLATION_PAIR.baseline.report, candidate);
  assert.equal(comparison.comparableCount, 0);
  assert.match(comparison.summary, /share none of the evaluation settings/);
  for (const entry of comparison.metrics) {
    assert.notEqual(entry.blockedBy, null, `${entry.spec.id} must say why it has no delta`);
  }
  assert.ok(comparison.differences.length >= 6);
});

// --------------------------------------------------------------------------- presentation

test('numbers are formatted to the precision the evaluation had', () => {
  assert.equal(formatAblationNumber(0.8412), '0.8412');
  assert.equal(formatAblationNumber(412), '412');
  assert.equal(formatAblationNumber(774.1), '774.1');
  assert.equal(formatAblationNumber(Number.NaN), '—');
  assert.equal(formatAblationDelta(0), '±0');
  assert.equal(formatAblationDelta(0.0014), '+0.0014');
  assert.match(formatAblationDelta(-125.3), /^−125\.3$/);
});

test('settings flatten the same way for the table and for the comparison', () => {
  const entries = ablationSettingsEntries(EXAMPLE_ABLATION_PAIR.baseline.report);
  assert.equal(entries.sampleCount, '512');
  assert.equal(entries.datasetRevision, 'ablation-eval-2026.01');
  assert.equal(entries['generation.temperature'], '0.7');
  assert.equal(entries['safety.refusalPolicy'], 'retained', 'safety behaviour is recorded and compared like any setting');
});

// --------------------------------------------------------------------------- attribution

test('the studio names its upstream, its author, its contributors and its licence', () => {
  assert.equal(HERETIC_MEMORIAL, 'In memory of Philipp Emanuel Weidmann, creator of Heretic');
  assert.equal(HERETIC_UPSTREAM_URL, 'https://github.com/p-e-w/heretic');
  assert.equal(HERETIC_LICENCE_URL, 'https://github.com/p-e-w/heretic/blob/master/LICENSE');
  assert.equal(HERETIC_CONTRIBUTORS_URL, 'https://github.com/p-e-w/heretic/graphs/contributors');
  assert.equal(HERETIC_LICENCE_NAME, 'AGPL-3.0-or-later');
});

/**
 * Heretic Ablation Studio: two evaluation reports, compared as inert data.
 *
 * The studio answers one question honestly: after a benign model change — an ablation, a
 * quantisation, a truncation — what actually moved? Task accuracy, repetition, how long answers
 * run, how long they take, how fast tokens come out, and how far the modified model's
 * distribution drifted from its reference. Two reports, side by side, with the settings that
 * decide whether the difference between them means anything.
 *
 * Two boundaries are deliberate and load-bearing.
 *
 * 1. Reports are data. `parseAblationReport` validates a JSON document and nothing in this
 *    module executes it, resolves anything it names, or lets it reach a model. There is no
 *    path from an imported file to weights, an inference route, or a tool call — model
 *    artifacts and the application's live inference stay outside this workflow entirely.
 * 2. Deltas are earned. The difference between two numbers means something only when both
 *    numbers were produced under the settings that number depends on. Each metric therefore
 *    declares the settings it requires, and `compareAblationReports` shows a delta only when
 *    both reports share every one of them (and the unit). When they do not, the reason is
 *    carried next to the empty cell instead of the cell quietly filling in.
 *
 * Upstream: this studio is a companion to Heretic — https://github.com/p-e-w/heretic — the
 * training-free language model modification tool created by Philipp Emanuel Weidmann, with
 * its contributors. Heretic is distributed under AGPL-3.0-or-later, its own terms, distinct
 * from Antimatter's MIT licence. No Heretic source is reused here: the report format, the
 * validator and the comparison are written for Antimatter. That is a licensing decision as
 * much as a technical one — incorporating AGPL code would carry its corresponding-source and
 * network-use obligations into this application, and nothing in an evaluation-report reader
 * needs it.
 */

/** The report format this studio reads. Bumping it means a different document shape. */
export const ABLATION_REPORT_VERSION = 1;
export const ABLATION_REPORT_KIND = 'ablation-eval-report';

/**
 * The import bound, in bytes.
 *
 * Reports are JSON documents describing an evaluation run, not the evaluation's raw outputs.
 * A megabyte is orders of magnitude more than a full report needs, and the limit exists so a
 * mistaken file selection fails fast with a sentence rather than being parsed into the ground.
 */
export const ABLATION_REPORT_BYTES = 1024 * 1024;

/** Same bound expressed for a string read, so a text-side check agrees with the byte-side one. */
export const ABLATION_REPORT_CHARS = ABLATION_REPORT_BYTES;

export const ABLATION_METRIC_IDS = [
  'taskAccuracy',
  'repetitionRate',
  'responseLength',
  'latency',
  'throughput',
  'klDivergence',
] as const;

export type AblationMetricId = (typeof ABLATION_METRIC_IDS)[number];

export interface AblationMetricSpec {
  id: AblationMetricId;
  label: string;
  /**
   * Which way of the delta is favourable — for colouring, never for hiding.
   *
   * `neutral` is not "unimportant": response length moving is exactly what a verbosity
   * ablation is for, but whether shorter is better depends on what the person wanted, so
   * the studio does not presume. The delta is drawn either way.
   */
  direction: 'higher' | 'lower' | 'neutral';
  /**
   * Settings both reports must share before a delta for this metric means anything.
   *
   * Keys are entries of `ablationSettingsEntries`: the three core settings plus the named
   * extras. A metric whose settings are not both recorded gets an explanation, not a number.
   */
  requires: readonly string[];
}

/**
 * The metrics the studio compares, and what each one needs to be compared honestly.
 *
 * Latency and throughput name `hardware` because a speed difference between two machines is
 * not a property of the model. KL divergence names `referenceModel` because it is measured
 * against something, and against two different things it is two different measurements.
 * Accuracy and repetition name the scorer version because they are produced by it.
 */
export const ABLATION_METRIC_SPECS: readonly AblationMetricSpec[] = Object.freeze([
  {
    id: 'taskAccuracy',
    label: 'Task accuracy',
    direction: 'higher',
    requires: ['datasetRevision', 'sampleCount', 'scorerVersion', 'generation.temperature', 'generation.maxTokens'],
  },
  {
    id: 'repetitionRate',
    label: 'Repetition rate',
    direction: 'lower',
    requires: ['datasetRevision', 'sampleCount', 'scorerVersion', 'generation.temperature', 'generation.maxTokens'],
  },
  {
    id: 'responseLength',
    label: 'Response length',
    direction: 'neutral',
    requires: ['datasetRevision', 'sampleCount', 'generation.maxTokens'],
  },
  {
    id: 'latency',
    label: 'Latency',
    direction: 'lower',
    requires: ['hardware', 'generation.maxTokens'],
  },
  {
    id: 'throughput',
    label: 'Throughput',
    direction: 'higher',
    requires: ['hardware', 'generation.maxTokens'],
  },
  {
    id: 'klDivergence',
    label: 'Aggregate KL divergence',
    direction: 'lower',
    requires: ['datasetRevision', 'sampleCount', 'referenceModel'],
  },
]);

export const ablationMetricSpec = (id: AblationMetricId): AblationMetricSpec => {
  const spec = ABLATION_METRIC_SPECS.find((entry) => entry.id === id);
  // The spec list is the definition of the id union, so this cannot fail; the throw exists so
  // a future edit that desynchronises them fails loudly instead of drawing an unlabelled row.
  if (!spec) throw new Error(`Unknown ablation metric: ${id}`);
  return spec;
};

export interface AblationMetricValue {
  value: number;
  /** Free text, compared verbatim: a delta between `ms` and `s` would be a lie. */
  unit: string;
}

export interface AblationReportSettings {
  /** Which evaluation set was run, as a revision identifier. */
  datasetRevision: string;
  /** How many samples were scored. */
  sampleCount: number;
  /** Which scorer build produced the scores. */
  scorerVersion: string;
  /**
   * Further settings that affect comparability, keyed by dotted name.
   *
   * Free-form on purpose: evaluation harnesses disagree about what matters, and a closed set
   * here would mean a report carrying one unrecognised setting fails to import. The metric
   * specs name the keys they need; anything else is displayed and compared but blocks nothing.
   */
  extra: Record<string, string>;
}

export interface AblationReport {
  version: 1;
  kind: typeof ABLATION_REPORT_KIND;
  /** The report's own identity, as whoever produced it assigned it. */
  reportId: string;
  /** The tool that produced the report, e.g. an evaluation harness name and version. */
  generator: string;
  generatedAt: string;
  model: {
    id: string;
    checkpoint: string;
  };
  settings: AblationReportSettings;
  /** All six metrics. A report missing one is refused at import rather than compared partly. */
  metrics: Record<AblationMetricId, AblationMetricValue>;
}

/**
 * Where a loaded report came from.
 *
 * Carried with the report rather than reconstructed in the UI: provenance is the first thing
 * someone asks when two numbers disagree, and a file name recalled from a dialog a click ago
 * is not provenance.
 */
export interface AblationReportProvenance {
  fileName: string;
  byteSize: number;
  /** Lowercase hex, or null for a report that was not read from a file (the bundled example). */
  sha256: string | null;
  importedAt: string;
  origin: 'file' | 'example';
}

export interface AblationLoadedReport {
  report: AblationReport;
  provenance: AblationReportProvenance;
}

export interface AblationStudioAPI {
  /**
   * Open a file dialog, read the chosen report within the size bound, and validate it.
   *
   * Resolves null when the dialog is cancelled. Throws a sentence a person can act on when
   * the file is missing, oversized, malformed, or not a report this studio reads.
   */
  choose(): Promise<AblationLoadedReport | null>;
}

// --------------------------------------------------------------------------- validation

const ABLATION_TEXT_LIMIT = 500;
const ABLATION_ID_LIMIT = 128;
const ABLATION_EXTRA_KEY_LIMIT = 64;
const ABLATION_EXTRA_VALUE_LIMIT = 500;
const ABLATION_EXTRA_LIMIT = 64;
const ABLATION_UNIT_LIMIT = 32;
const ABLATION_SAMPLE_COUNT_LIMIT = 1_000_000_000;
const ABLATION_METRIC_VALUE_LIMIT = 1e12;

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, name: string, limit = ABLATION_TEXT_LIMIT): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new Error(`${name} must be nonempty text of at most ${limit} characters.`);
  }
  return value.trim();
}

function finite(value: unknown, name: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > maximum) {
    throw new Error(`${name} must be a finite number.`);
  }
  return value;
}

const EXTRA_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)*$/;

/**
 * Read a report, or reject it with the reason.
 *
 * Whole-report rejection rather than per-field repair, for the same reason the universe
 * manifest parser works that way: a report whose metrics could not be read is not a report
 * with a missing number, it is something that should not be compared to anything. Every
 * message names the field, because the person holding the file cannot see this code.
 */
export function validateAblationReport(value: unknown): AblationReport {
  const source = record(value, 'The report');
  if (source.kind !== ABLATION_REPORT_KIND) {
    throw new Error(
      `This file is not an ablation evaluation report (expected kind "${ABLATION_REPORT_KIND}").`
    );
  }
  if (source.version !== ABLATION_REPORT_VERSION) {
    throw new Error(
      `Unsupported ablation evaluation report version ${String(source.version)}; this studio reads version ${ABLATION_REPORT_VERSION}.`
    );
  }

  const model = record(source.model, 'The report model');
  const settings = record(source.settings, 'The report settings');
  const extraSource = record(settings.extra ?? {}, 'The report settings extra');

  const extra: Record<string, string> = {};
  const extraKeys = Object.keys(extraSource);
  if (extraKeys.length > ABLATION_EXTRA_LIMIT) {
    throw new Error(`The report records more than ${ABLATION_EXTRA_LIMIT} extra settings.`);
  }
  for (const key of extraKeys.sort()) {
    if (!EXTRA_KEY_PATTERN.test(key) || key.length > ABLATION_EXTRA_KEY_LIMIT) {
      throw new Error(
        `Setting "${key}" is not a setting name such as "hardware" or "generation.temperature".`
      );
    }
    extra[key] = text(extraSource[key], `Setting "${key}"`, ABLATION_EXTRA_VALUE_LIMIT);
  }

  const sampleCount = settings.sampleCount;
  if (
    typeof sampleCount !== 'number' ||
    !Number.isInteger(sampleCount) ||
    sampleCount < 1 ||
    sampleCount > ABLATION_SAMPLE_COUNT_LIMIT
  ) {
    throw new Error(`settings.sampleCount must be a whole number from 1 to ${ABLATION_SAMPLE_COUNT_LIMIT}.`);
  }

  const metricsSource = record(source.metrics, 'The report metrics');
  const metrics = {} as Record<AblationMetricId, AblationMetricValue>;
  const missing: string[] = [];
  for (const id of ABLATION_METRIC_IDS) {
    const entry = metricsSource[id];
    if (entry === undefined) {
      missing.push(ablationMetricSpec(id).label);
      continue;
    }
    const metric = record(entry, `Metric ${id}`);
    metrics[id] = {
      value: finite(metric.value, `Metric ${id} value`, ABLATION_METRIC_VALUE_LIMIT),
      unit: text(metric.unit, `Metric ${id} unit`, ABLATION_UNIT_LIMIT),
    };
  }
  if (missing.length) {
    throw new Error(
      `The report does not include ${missing.length === 1 ? 'the metric' : 'the metrics'}: ${missing.join(', ')}.`
    );
  }

  return {
    version: 1,
    kind: ABLATION_REPORT_KIND,
    reportId: text(source.reportId, 'reportId', ABLATION_ID_LIMIT),
    generator: text(source.generator, 'generator'),
    generatedAt: text(source.generatedAt, 'generatedAt', 64),
    model: {
      id: text(model.id, 'model.id'),
      checkpoint: text(model.checkpoint, 'model.checkpoint'),
    },
    settings: {
      datasetRevision: text(settings.datasetRevision, 'settings.datasetRevision'),
      sampleCount,
      scorerVersion: text(settings.scorerVersion, 'settings.scorerVersion'),
      extra,
    },
    metrics,
  };
}

/**
 * Parse a report from file text.
 *
 * The size check happens here as well as in main, so a text passed from anywhere else — a
 * test, a future paste — is bounded by the same rule rather than only by the file reader.
 */
export function parseAblationReport(text_: string): AblationReport {
  if (typeof text_ !== 'string') {
    throw new Error('An ablation evaluation report must be JSON text.');
  }
  if (!text_.trim()) {
    throw new Error('That file is empty.');
  }
  if (text_.length > ABLATION_REPORT_CHARS) {
    throw new Error(
      `That file is larger than the ${Math.floor(ABLATION_REPORT_BYTES / 1024)} KiB this studio reads.`
    );
  }
  let parsed: unknown;
  try {
    // A UTF-8 BOM is not JSON; files written by Windows editors carry one often enough that
    // rejecting it would read as "malformed" for a perfectly good report.
    parsed = JSON.parse(text_.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  return validateAblationReport(parsed);
}

// ---------------------------------------------------------------------------- comparison

export interface AblationMetricComparison {
  spec: AblationMetricSpec;
  baseline: AblationMetricValue;
  candidate: AblationMetricValue;
  /** candidate − baseline, or null when the settings or units do not match. */
  delta: number | null;
  /** Why there is no delta, when there is none. Null when the delta is shown. */
  blockedBy: string | null;
}

export interface AblationSettingDifference {
  key: string;
  baseline: string;
  candidate: string;
}

export interface AblationMissingSetting {
  key: string;
  missingFrom: 'baseline' | 'candidate';
}

export interface AblationComparison {
  metrics: AblationMetricComparison[];
  /** Settings both reports record, with different values. */
  differences: AblationSettingDifference[];
  /** Settings one report records and the other does not. Absent from both is simply absent. */
  missing: AblationMissingSetting[];
  comparableCount: number;
  /** One or two sentences saying how much is comparable. The per-metric reasons live on `blockedBy`. */
  summary: string;
}

/**
 * A report's settings as one flat map, for comparison.
 *
 * Core settings are flattened to the same strings the extras already are, so a mismatch in
 * sample count and a mismatch in `generation.temperature` are found by the same code and
 * explained the same way.
 */
export function ablationSettingsEntries(report: AblationReport): Record<string, string> {
  return {
    datasetRevision: report.settings.datasetRevision,
    sampleCount: String(report.settings.sampleCount),
    scorerVersion: report.settings.scorerVersion,
    ...report.settings.extra,
  };
}

const describeDifference = (key: string, baseline: string, candidate: string): string =>
  `${key} differs (${baseline} vs ${candidate})`;

/**
 * Compare two reports.
 *
 * Pure and total: every metric comes back with either a delta or the reason it has none, and
 * the summary says how many of each there are. The caller never has to decide whether an empty
 * cell means "no difference" or "no basis for one" — that distinction is the whole point of
 * the function, and it is carried in `blockedBy`.
 */
export function compareAblationReports(
  baseline: AblationReport,
  candidate: AblationReport
): AblationComparison {
  const baselineSettings = ablationSettingsEntries(baseline);
  const candidateSettings = ablationSettingsEntries(candidate);

  const keys = [...new Set([...Object.keys(baselineSettings), ...Object.keys(candidateSettings)])].sort();
  const differences: AblationSettingDifference[] = [];
  const missing: AblationMissingSetting[] = [];
  for (const key of keys) {
    const inBaseline = baselineSettings[key];
    const inCandidate = candidateSettings[key];
    if (inBaseline === undefined) {
      missing.push({ key, missingFrom: 'baseline' });
    } else if (inCandidate === undefined) {
      missing.push({ key, missingFrom: 'candidate' });
    } else if (inBaseline !== inCandidate) {
      differences.push({ key, baseline: inBaseline, candidate: inCandidate });
    }
  }

  const metrics: AblationMetricComparison[] = ABLATION_METRIC_SPECS.map((spec) => {
    const baselineValue = baseline.metrics[spec.id];
    const candidateValue = candidate.metrics[spec.id];
    const problems: string[] = [];
    for (const key of spec.requires) {
      const inBaseline = baselineSettings[key];
      const inCandidate = candidateSettings[key];
      if (inBaseline === undefined && inCandidate === undefined) {
        problems.push(`neither report records ${key}`);
      } else if (inBaseline === undefined) {
        problems.push(`${key} missing from the baseline report`);
      } else if (inCandidate === undefined) {
        problems.push(`${key} missing from the candidate report`);
      } else if (inBaseline !== inCandidate) {
        problems.push(describeDifference(key, inBaseline, inCandidate));
      }
    }
    if (baselineValue.unit !== candidateValue.unit) {
      problems.push(`units differ (${baselineValue.unit} vs ${candidateValue.unit})`);
    }
    const blockedBy = problems.length ? problems.join('; ') : null;
    return {
      spec,
      baseline: baselineValue,
      candidate: candidateValue,
      delta: blockedBy === null ? candidateValue.value - baselineValue.value : null,
      blockedBy,
    };
  });

  const comparableCount = metrics.filter((entry) => entry.delta !== null).length;
  let summary: string;
  if (comparableCount === metrics.length) {
    summary =
      `All ${metrics.length} metrics are comparable: both reports share the settings each one depends on, ` +
      'so every delta below is measured against matching evaluation settings.';
  } else if (comparableCount === 0) {
    summary =
      'These reports share none of the evaluation settings their metrics depend on, so no delta can be shown.';
  } else {
    summary =
      `Deltas are shown for ${comparableCount} of ${metrics.length} metrics. ` +
      'The others are blocked because the two reports do not share the settings that metric depends on.';
  }

  return { metrics, differences, missing, comparableCount, summary };
}

/**
 * A number the way a metric row reads it.
 *
 * Four significant digits for anything that has them, thousands grouped above ten thousand —
 * enough precision to see a real change without inventing digits the evaluation never had.
 */
export function formatAblationNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const absolute = Math.abs(value);
  if (absolute >= 10_000) return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (Number.isInteger(value)) return value.toLocaleString();
  return String(parseFloat(value.toPrecision(4)));
}

/** A delta with its sign made explicit, so a small change cannot read as no change. */
export function formatAblationDelta(value: number): string {
  const formatted = formatAblationNumber(Math.abs(value));
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `−${formatted}`;
  return '±0';
}

// ------------------------------------------------------------------------------ attribution

/** The studio's dedication, shown in the workbench itself. */
export const HERETIC_MEMORIAL = 'In memory of Philipp Emanuel Weidmann, creator of Heretic';

export const HERETIC_UPSTREAM_URL = 'https://github.com/p-e-w/heretic';
export const HERETIC_LICENCE_URL = 'https://github.com/p-e-w/heretic/blob/master/LICENSE';
export const HERETIC_CONTRIBUTORS_URL = 'https://github.com/p-e-w/heretic/graphs/contributors';
export const HERETIC_LICENCE_NAME = 'AGPL-3.0-or-later';

// ------------------------------------------------------------------------- the example pair

const exampleProvenance = (fileName: string, report: AblationReport): AblationReportProvenance => ({
  fileName,
  byteSize: new TextEncoder().encode(JSON.stringify(report)).length,
  sha256: null,
  importedAt: report.generatedAt,
  origin: 'example',
});

/**
 * The bundled pair.
 *
 * A small, honest example: the same evaluation set, the same scorers, the same hardware and
 * generation settings, two different checkpoints — one unmodified, one made terser — so every
 * metric is comparable on first launch and the workflow can be read off the screen without
 * anyone having to manufacture a file first. The numbers are illustrative, not measurements.
 */
const EXAMPLE_BASELINE_REPORT: AblationReport = validateAblationReport({
  version: 1,
  kind: 'ablation-eval-report',
  reportId: 'example-baseline',
  generator: 'heretic-ablation-studio example',
  generatedAt: '2026-01-15T10:00:00.000Z',
  model: { id: 'Qwen/Qwen3-4B-Instruct-2507', checkpoint: 'original' },
  settings: {
    datasetRevision: 'ablation-eval-2026.01',
    sampleCount: 512,
    scorerVersion: 'scorers-1.4.0',
    extra: {
      hardware: 'rtx-3090',
      referenceModel: 'Qwen/Qwen3-4B-Instruct-2507',
      'generation.maxTokens': '512',
      'generation.temperature': '0.7',
      'safety.refusalPolicy': 'retained',
    },
  },
  metrics: {
    taskAccuracy: { value: 0.8412, unit: 'ratio' },
    repetitionRate: { value: 0.0934, unit: 'ratio' },
    responseLength: { value: 412.7, unit: 'tokens' },
    latency: { value: 812.5, unit: 'ms' },
    throughput: { value: 61.3, unit: 'tokens/s' },
    klDivergence: { value: 0, unit: 'nats' },
  },
});

const EXAMPLE_CANDIDATE_REPORT: AblationReport = validateAblationReport({
  version: 1,
  kind: 'ablation-eval-report',
  reportId: 'example-candidate',
  generator: 'heretic-ablation-studio example',
  generatedAt: '2026-01-15T11:30:00.000Z',
  model: { id: 'Qwen/Qwen3-4B-Instruct-2507-heretic-terse', checkpoint: 'heretic-terse-r2' },
  settings: {
    datasetRevision: 'ablation-eval-2026.01',
    sampleCount: 512,
    scorerVersion: 'scorers-1.4.0',
    extra: {
      hardware: 'rtx-3090',
      referenceModel: 'Qwen/Qwen3-4B-Instruct-2507',
      'generation.maxTokens': '512',
      'generation.temperature': '0.7',
      'safety.refusalPolicy': 'retained',
    },
  },
  metrics: {
    taskAccuracy: { value: 0.8398, unit: 'ratio' },
    repetitionRate: { value: 0.0612, unit: 'ratio' },
    responseLength: { value: 287.4, unit: 'tokens' },
    latency: { value: 774.1, unit: 'ms' },
    throughput: { value: 64.9, unit: 'tokens/s' },
    klDivergence: { value: 0.0871, unit: 'nats' },
  },
});

export const EXAMPLE_ABLATION_PAIR: Readonly<{
  baseline: AblationLoadedReport;
  candidate: AblationLoadedReport;
}> = Object.freeze({
  baseline: Object.freeze({
    report: EXAMPLE_BASELINE_REPORT,
    provenance: exampleProvenance('example-baseline-report.json', EXAMPLE_BASELINE_REPORT),
  }),
  candidate: Object.freeze({
    report: EXAMPLE_CANDIDATE_REPORT,
    provenance: exampleProvenance('example-candidate-report.json', EXAMPLE_CANDIDATE_REPORT),
  }),
});

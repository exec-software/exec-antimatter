import { useEffect, useMemo } from 'react';
import { FlaskConical, FolderOpen, Sparkles, Trash2, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  HERETIC_CONTRIBUTORS_URL,
  HERETIC_LICENCE_NAME,
  HERETIC_LICENCE_URL,
  HERETIC_MEMORIAL,
  HERETIC_UPSTREAM_URL,
  compareAblationReports,
  formatAblationDelta,
  formatAblationNumber,
  type AblationComparison,
  type AblationLoadedReport,
  type AblationMetricComparison,
} from '../../../../../src/api/ablationStudio';
import { useAblationReports, type AblationSlot } from './useAblationReports';

/**
 * Heretic Ablation Studio's workbench.
 *
 * One screen: the two reports with their provenance, the six metrics with the deltas those
 * reports have earned, and the attribution the studio carries wherever it is opened. There
 * are no regions to arrange and no documents to manage, because a comparison you can dock
 * in pieces is a comparison you can accidentally close the half of.
 *
 * Nothing here reaches for a model, a generator or an inference route. The only thing this
 * surface does with a report is display what it recorded and subtract two numbers that were
 * produced under the settings both reports agree on.
 */

export interface AblationWorkbenchProps {
  /** Whether the licence manager is open beside the studio. */
  settingsOpen: boolean;
  /** The licence manager itself, supplied by the page that owns it. */
  settings?: React.ReactNode;
  /** One line about what the studio is showing, for the floating conversation. */
  onContextChange?: (context: string) => void;
}

interface ToolButtonProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  children: React.ReactNode;
}

function ToolButton({ icon: Icon, label, onClick, disabled, primary, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] transition disabled:opacity-40 ${
        primary
          ? 'border-primary/50 bg-primary/10 text-primary hover:bg-primary/15'
          : 'border-line text-ink hover:border-primary/60 hover:text-ink'
      }`}
    >
      <Icon size={13} />
      {children}
    </button>
  );
}

const formatBytes = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;

const shortHash = (hash: string | null): string => (hash ? `${hash.slice(0, 12)}…` : '—');

const formatMoment = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};

/** One provenance or setting line in a report card. */
function ReportRow({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 px-3 py-1.5">
      <dt className="text-[10px] uppercase tracking-wide text-ink-3">{label}</dt>
      <dd className="min-w-0 text-[11px] text-ink">
        <span className="block break-words">{value}</span>
        {detail && <span className="block break-words text-[10px] text-ink-3">{detail}</span>}
      </dd>
    </div>
  );
}

function ReportCard({
  slot,
  loaded,
  busy,
  onImport,
  onClear,
}: {
  slot: AblationSlot;
  loaded: AblationLoadedReport | null;
  busy: boolean;
  onImport: () => void;
  onClear: () => void;
}) {
  const label = slot === 'baseline' ? 'Baseline' : 'Candidate';
  if (!loaded) {
    return (
      <section
        aria-label={`${label} report`}
        className="flex flex-col items-center justify-center gap-3 rounded border border-dashed border-line p-5 text-center"
      >
        <p className="text-[10px] font-medium uppercase tracking-wide text-ink-3">{label}</p>
        <p className="text-xs leading-relaxed text-ink-3">No report imported yet.</p>
        <ToolButton icon={FolderOpen} label={`Import the ${slot} report`} onClick={onImport} disabled={busy}>
          Import {slot}
        </ToolButton>
      </section>
    );
  }
  const { report, provenance } = loaded;
  const extras = Object.entries(report.settings.extra);
  return (
    <section aria-label={`${label} report`} className="rounded border border-line bg-surface-2">
      <header className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-ink-3">{label}</h3>
        <button
          type="button"
          aria-label={`Clear the ${slot} report`}
          title={`Clear the ${slot} report`}
          onClick={onClear}
          disabled={busy}
          className="rounded p-1 text-ink-3 transition hover:bg-surface-3 hover:text-ink disabled:opacity-40"
        >
          <X size={12} />
        </button>
      </header>
      <dl className="divide-y divide-line">
        <ReportRow
          label="Source"
          value={provenance.origin === 'example' ? 'Bundled example pair' : provenance.fileName}
          detail={`${formatBytes(provenance.byteSize)} · sha256 ${shortHash(provenance.sha256)} · imported ${formatMoment(provenance.importedAt)}`}
        />
        <ReportRow label="Report" value={report.reportId} detail={`${report.generator} · generated ${formatMoment(report.generatedAt)}`} />
        <ReportRow label="Model" value={report.model.id} detail={`checkpoint ${report.model.checkpoint}`} />
        <ReportRow
          label="Dataset"
          value={report.settings.datasetRevision}
          detail={`${report.settings.sampleCount.toLocaleString()} samples · scorer ${report.settings.scorerVersion}`}
        />
        {extras.map(([key, value]) => (
          <ReportRow key={key} label={key} value={value} />
        ))}
      </dl>
    </section>
  );
}

const deltaClass = (entry: AblationMetricComparison): string => {
  if (entry.delta === null) return 'text-ink-3';
  if (entry.delta === 0) return 'text-ink-3';
  const favourable =
    entry.spec.direction === 'neutral'
      ? null
      : entry.spec.direction === 'higher'
        ? entry.delta > 0
        : entry.delta < 0;
  if (favourable === null) return 'text-ink-2';
  return favourable ? 'text-success' : 'text-danger';
};

function MetricRow({ entry }: { entry: AblationMetricComparison }) {
  const unitsMatch = entry.baseline.unit === entry.candidate.unit;
  return (
    <tr>
      <th scope="row" className="px-3 py-1.5 text-left font-normal text-ink">
        {entry.spec.label}
        <span className="ml-1.5 text-[10px] text-ink-3">
          {unitsMatch ? entry.baseline.unit : `${entry.baseline.unit} / ${entry.candidate.unit}`}
        </span>
      </th>
      <td className="px-3 py-1.5 text-right tabular-nums text-ink">{formatAblationNumber(entry.baseline.value)}</td>
      <td className="px-3 py-1.5 text-right tabular-nums text-ink">{formatAblationNumber(entry.candidate.value)}</td>
      <td className="px-3 py-1.5 text-right tabular-nums">
        {entry.delta === null ? (
          <span className="text-ink-3" title={entry.blockedBy ?? undefined} aria-label={`No delta: ${entry.blockedBy ?? 'not comparable'}`}>
            —
          </span>
        ) : (
          <span className={deltaClass(entry)}>{formatAblationDelta(entry.delta)}</span>
        )}
      </td>
    </tr>
  );
}

function ComparisonSection({ comparison }: { comparison: AblationComparison }) {
  const blocked = comparison.metrics.filter((entry) => entry.blockedBy !== null);
  const allComparable = blocked.length === 0;
  return (
    <section aria-label="Metric comparison" className="rounded border border-line bg-surface-2">
      <header className="border-b border-line px-3 py-1.5">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Metrics</h3>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-line text-left text-[10px] uppercase tracking-wide text-ink-3">
              <th scope="col" className="px-3 py-1.5 font-medium">Metric</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">Baseline</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">Candidate</th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">Delta</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {comparison.metrics.map((entry) => (
              <MetricRow key={entry.spec.id} entry={entry} />
            ))}
          </tbody>
        </table>
      </div>
      <div role="status" className="space-y-1.5 border-t border-line px-3 py-2">
        <p className="text-[11px] leading-relaxed text-ink-2">{comparison.summary}</p>
        {!allComparable && (
          <ul className="space-y-0.5">
            {blocked.map((entry) => (
              <li key={entry.spec.id} className="text-[10px] leading-relaxed text-ink-3">
                {entry.spec.label} has no delta: {entry.blockedBy}.
              </li>
            ))}
          </ul>
        )}
        {comparison.differences.length > 0 && (
          <p className="text-[10px] leading-relaxed text-ink-3">
            Differing settings:{' '}
            {comparison.differences
              .map((entry) => `${entry.key} (${entry.baseline} vs ${entry.candidate})`)
              .join(' · ')}
          </p>
        )}
        {comparison.missing.length > 0 && (
          <p className="text-[10px] leading-relaxed text-ink-3">
            Recorded by one report only:{' '}
            {comparison.missing.map((entry) => `${entry.key} (missing from the ${entry.missingFrom} report)`).join(' · ')}
          </p>
        )}
        <p className="text-[10px] leading-relaxed text-ink-3">
          A delta appears only where both reports share every setting that metric depends on and report the same
          unit. Green marks the favourable direction; grey is a descriptive change.
        </p>
      </div>
    </section>
  );
}

export function AblationWorkbench({ settingsOpen, settings, onContextChange }: AblationWorkbenchProps) {
  const { baseline, candidate, busy, error, setError, importReport, loadExample, clearSlot, clear } =
    useAblationReports();
  const comparison = useMemo(
    () => (baseline && candidate ? compareAblationReports(baseline.report, candidate.report) : null),
    [baseline, candidate]
  );

  /**
   * The line of orientation the floating chat carries.
   *
   * What is being compared and how much of it is comparable — not the metrics themselves:
   * a person asking the assistant a question about this screen can name the reports, and the
   * tools can read the numbers without them being pushed into every turn.
   */
  useEffect(() => {
    if (comparison && baseline && candidate) {
      onContextChange?.(
        `Heretic Ablation Studio. Comparing baseline "${baseline.report.reportId}" (${baseline.report.model.id}) ` +
          `against candidate "${candidate.report.reportId}" (${candidate.report.model.id}). ` +
          `${comparison.comparableCount} of ${comparison.metrics.length} metrics comparable.`
      );
    } else if (baseline || candidate) {
      const present = baseline ? 'baseline' : 'candidate';
      const wanted = baseline ? 'candidate' : 'baseline';
      onContextChange?.(
        `Heretic Ablation Studio. The ${present} report is loaded (${(baseline ?? candidate)!.report.reportId}); waiting for the ${wanted} report.`
      );
    } else {
      onContextChange?.('Heretic Ablation Studio. No evaluation reports loaded.');
    }
  }, [baseline, candidate, comparison, onContextChange]);

  const status = comparison
    ? `${comparison.comparableCount} of ${comparison.metrics.length} metrics comparable`
    : baseline && candidate
      ? 'Comparing…'
      : baseline || candidate
        ? 'One report loaded'
        : 'No reports loaded';

  return (
    <section aria-label="Heretic Ablation Studio" className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
        <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1">
          <ToolButton
            icon={FolderOpen}
            label="Import baseline"
            primary={!baseline}
            disabled={busy !== null}
            onClick={() => void importReport('baseline')}
          >
            Import baseline
          </ToolButton>
          <ToolButton
            icon={FolderOpen}
            label="Import candidate"
            primary={!candidate && !!baseline}
            disabled={busy !== null}
            onClick={() => void importReport('candidate')}
          >
            Import candidate
          </ToolButton>
          <ToolButton icon={Sparkles} label="Load the example pair" disabled={busy !== null} onClick={loadExample}>
            Example pair
          </ToolButton>
          <ToolButton
            icon={Trash2}
            label="Clear both reports"
            disabled={busy !== null || (!baseline && !candidate)}
            onClick={clear}
          >
            Clear
          </ToolButton>
          <span role="status" className="ml-auto px-1 text-[10px] text-ink-3">
            {busy ? `Reading the ${busy} report…` : status}
          </span>
        </header>

        {error && (
          <div role="alert" className="flex shrink-0 items-start gap-2 border-b border-line bg-danger/10 px-3 py-2 text-xs text-danger">
            <span className="flex-1">{error}</span>
            <button
              type="button"
              aria-label="Dismiss the import error"
              onClick={() => setError('')}
              className="rounded p-0.5 hover:bg-danger/10"
            >
              <X size={12} />
            </button>
          </div>
        )}

        {!baseline && !candidate ? (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
            <div className="max-w-xl space-y-5 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-surface-2 text-primary">
                <FlaskConical size={27} strokeWidth={1.4} />
              </div>
              <div>
                <h2 className="text-lg font-medium text-ink">Compare an ablation, side by side.</h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-3">
                  Import a baseline and a candidate evaluation report to see how a benign model change moves task
                  accuracy, repetition rate, response length, latency, throughput and aggregate KL divergence —
                  with provenance, settings and deltas that are only shown where the two reports agree on how the
                  evaluation was run.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <ToolButton icon={FolderOpen} label="Import baseline" primary onClick={() => void importReport('baseline')}>
                  Import baseline
                </ToolButton>
                <ToolButton icon={Sparkles} label="Load the example pair" onClick={loadExample}>
                  Load the example pair
                </ToolButton>
              </div>
              <p className="text-[10px] leading-relaxed text-ink-3">
                Reports are read as inert data on this machine. The studio never loads weights, never runs inference,
                and never changes the safety behaviour recorded in either configuration — it only reads what each
                evaluation recorded. Model artifacts and the application's inference routes stay outside this workflow.
              </p>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="space-y-3 p-3">
              <div className="grid gap-3 lg:grid-cols-2">
                <ReportCard
                  slot="baseline"
                  loaded={baseline}
                  busy={busy !== null}
                  onImport={() => void importReport('baseline')}
                  onClear={() => clearSlot('baseline')}
                />
                <ReportCard
                  slot="candidate"
                  loaded={candidate}
                  busy={busy !== null}
                  onImport={() => void importReport('candidate')}
                  onClear={() => clearSlot('candidate')}
                />
              </div>
              {baseline && candidate && comparison && <ComparisonSection comparison={comparison} />}
              {(!baseline || !candidate) && (
                <p role="status" className="rounded border border-dashed border-line p-3 text-center text-xs text-ink-3">
                  Import the {baseline ? 'candidate' : 'baseline'} report to see the comparison.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Always drawn, empty state or not: the dedication and the upstream's own terms are
            part of what this studio is, not a footnote behind a menu. */}
        <footer className="shrink-0 border-t border-line bg-surface-2 px-3 py-2 text-[10px] leading-relaxed text-ink-3">
          <p>
            <span className="text-ink-2">{HERETIC_MEMORIAL}.</span> Heretic Ablation Studio accompanies{' '}
            <a
              href={HERETIC_UPSTREAM_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-2 hover:underline"
            >
              Heretic
            </a>
            , the training-free language model modification tool, and credits{' '}
            <a
              href={HERETIC_CONTRIBUTORS_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-2 hover:underline"
            >
              its contributors
            </a>
            .
          </p>
          <p className="mt-0.5">
            Heretic is © 2025–2026 Philipp Emanuel Weidmann + contributors, licensed under{' '}
            <a
              href={HERETIC_LICENCE_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline-offset-2 hover:underline"
            >
              {HERETIC_LICENCE_NAME}
            </a>{' '}
            — its own terms, separate from Antimatter's MIT licence. This studio reuses no Heretic source: it reads
            evaluation reports as data.
          </p>
        </footer>
      </div>

      {settingsOpen && settings && (
        <aside aria-label="Licences" className="w-72 shrink-0 overflow-y-auto border-l border-line bg-surface-2">
          {settings}
        </aside>
      )}
    </section>
  );
}

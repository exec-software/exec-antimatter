import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Box, Check, CircleSlash, Download, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import {
  formatBytes, isRequired,
  type ComponentReport, type InstallProgress, type StackPlan, type StackReport,
} from '../../../../src/api/modelStack';

/**
 * First run: what this machine needs, what it would cost, and under what terms.
 *
 * Shown instead of the workbench the first time the panel opens, and reachable from the toolbar
 * afterwards. It is a consent screen rather than a progress dialog, and the ordering reflects
 * that — what was found, then what would be downloaded, then the licences, then the button. The
 * licences are not behind a disclosure triangle: one of them restricts commercial use and
 * another excludes three jurisdictions, which is the kind of thing somebody building a game to
 * sell has to see before twenty gigabytes move, not after.
 *
 * "Continue without generating" is a first-class choice on this screen. Importing, inspecting,
 * shading and annotating meshes all work with nothing installed, and a workbench that refuses to
 * open until a multi-gigabyte download finishes is a workbench people close.
 */

interface Props {
  report: StackReport;
  plan: StackPlan;
  progress: InstallProgress;
  onInstall(includeTextures: boolean): Promise<void>;
  onCancel(): void;
  onRefresh(): void;
  onRemove(): void;
  onSkip(): void;
  /** Shown when the panel is reachable behind this screen rather than blocked by it. */
  dismissible: boolean;
}

const STATE_LABEL: Record<ComponentReport['state'], string> = {
  ready: 'Ready', absent: 'Not installed', unusable: 'Needs replacing', unsupported: 'Unsupported here',
};

function StateMark({ state }: { state: ComponentReport['state'] }) {
  if (state === 'ready') return <Check size={13} className="shrink-0 text-emerald-400" />;
  if (state === 'unsupported') return <CircleSlash size={13} className="shrink-0 text-neutral-500" />;
  if (state === 'unusable') return <AlertTriangle size={13} className="shrink-0 text-amber-400" />;
  return <Download size={13} className="shrink-0 text-neutral-400" />;
}

export function SetupGate({
  report, plan, progress, onInstall, onCancel, onRefresh, onRemove, onSkip, dismissible,
}: Props) {
  const [includeTextures, setIncludeTextures] = useState(true);
  const [accepted, setAccepted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // Accepting licences cannot carry across a change to what is being installed: adding the
  // texture pass adds a licence, and a tick from before it was added has not been given for it.
  useEffect(() => { setAccepted(false); }, [includeTextures, plan.licences.map((entry) => entry.id).join('|')]);

  const running = progress.phase === 'running';
  const start = useCallback(async () => {
    setFailure(null);
    try { await onInstall(includeTextures); }
    catch (error) { setFailure(error instanceof Error ? error.message : 'The installer could not be started.'); }
  }, [onInstall, includeTextures]);

  const relevant = report.components.filter((entry) => includeTextures || entry.component !== 'texture-weights');
  const needsLicences = plan.licences.length > 0;

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 text-xs text-neutral-200">
      <header className="flex items-start gap-2">
        <Box size={18} className="mt-0.5 shrink-0 text-sky-400" />
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-neutral-100">Set up the 3D stack</h2>
          <p className="mt-1 text-[11px] leading-relaxed text-neutral-400">
            3D Studio needs a local model stack before it can generate anything. Everything below is
            installed under one directory in your Antimatter profile and can be removed in one action.
            Importing, inspecting and shading meshes works without any of it.
          </p>
        </div>
      </header>

      {/* What this machine is */}
      <section className="rounded border border-neutral-800 bg-neutral-900/50 p-2">
        <h3 className="mb-1 font-medium text-neutral-300">This machine</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px] text-neutral-400">
          <dt>Platform</dt><dd className="text-neutral-300">{report.platform}</dd>
          <dt>Accelerator</dt>
          <dd className="text-neutral-300">
            {report.gpu.accelerator.toUpperCase()}
            {report.gpu.name ? ` — ${report.gpu.name}` : ''}
            {report.gpu.vramGib !== null ? ` (${report.gpu.vramGib} GiB)` : ''}
          </dd>
          {report.gpu.driver && (<><dt>Driver</dt><dd className="text-neutral-300">{report.gpu.driver}</dd></>)}
        </dl>
        {report.gpu.warning && (
          <p className="mt-1.5 flex gap-1.5 rounded bg-amber-950/50 p-1.5 text-[11px] leading-relaxed text-amber-200">
            <AlertTriangle size={13} className="mt-px shrink-0" />
            <span>{report.gpu.warning}</span>
          </p>
        )}
      </section>

      {/* Components */}
      <section className="rounded border border-neutral-800 bg-neutral-900/50 p-2">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="font-medium text-neutral-300">Components</h3>
          <button
            type="button"
            onClick={onRefresh}
            disabled={running}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
          >
            <RefreshCw size={11} /> Re-check
          </button>
        </div>
        <ul className="space-y-1">
          {relevant.map((entry) => (
            <li key={entry.component} className="flex items-start gap-1.5">
              <StateMark state={entry.state} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-neutral-200">{entry.component}</span>
                  <span className={`text-[10px] ${entry.state === 'ready' ? 'text-emerald-400' : 'text-neutral-500'}`}>
                    {STATE_LABEL[entry.state]}
                  </span>
                  {entry.found && <span className="text-[10px] text-neutral-500">{entry.found}</span>}
                  {!isRequired(entry.component) && <span className="text-[10px] text-neutral-600">optional</span>}
                </div>
                <p className="text-[11px] leading-snug text-neutral-500">{entry.detail}</p>
              </div>
            </li>
          ))}
        </ul>
        <label className="mt-2 flex items-start gap-1.5 text-[11px] text-neutral-300">
          <input
            type="checkbox"
            checked={includeTextures}
            disabled={running}
            onChange={(event) => setIncludeTextures(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            Include the texture pass (Hunyuan3D-Paint). Without it you can generate geometry and
            texture nothing; you can add it later.
          </span>
        </label>
      </section>

      {/* The plan */}
      {!plan.complete && (
        <section className="rounded border border-neutral-800 bg-neutral-900/50 p-2">
          <h3 className="mb-1 font-medium text-neutral-300">What would be installed</h3>
          <ul className="space-y-1">
            {plan.steps.map((step) => (
              <li key={step.component} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-neutral-200">{step.title}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-neutral-500">
                  {step.downloadBytes > 0 ? formatBytes(step.downloadBytes) : 'local'}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-1.5 flex items-baseline justify-between border-t border-neutral-800 pt-1.5 text-[11px]">
            <span className="text-neutral-400">Download / on disk</span>
            <span className="tabular-nums text-neutral-200">
              {formatBytes(plan.downloadBytes)} / {formatBytes(plan.diskBytes)}
            </span>
          </div>
        </section>
      )}

      {/* Licences */}
      {needsLicences && (
        <section className="rounded border border-amber-900/60 bg-amber-950/25 p-2">
          <h3 className="mb-1 font-medium text-amber-200">Licences you are accepting</h3>
          <ul className="space-y-1.5">
            {plan.licences.map((licence) => (
              <li key={licence.id}>
                <div className="font-medium text-amber-100">{licence.id}</div>
                <p className="text-[11px] leading-relaxed text-amber-200/80">{licence.note}</p>
                <a
                  href={licence.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-[11px] text-sky-300 underline"
                >
                  Read the terms
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] leading-relaxed text-amber-200/70">
            Model weights are not covered by Antimatter’s own MIT licence, and assets you generate
            carry the terms of whatever produced them.
          </p>
          <label className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-100">
            <input
              type="checkbox"
              checked={accepted}
              disabled={running}
              onChange={(event) => setAccepted(event.target.checked)}
              className="mt-0.5"
            />
            <span>I have read these terms and accept them for my intended use.</span>
          </label>
        </section>
      )}

      {/* Progress */}
      {progress.phase !== 'idle' && (
        <section className="rounded border border-neutral-800 bg-neutral-900/50 p-2">
          <div className="flex items-center gap-1.5">
            {running && <Loader2 size={13} className="animate-spin text-sky-400" />}
            <span className="font-medium text-neutral-200">
              {progress.phase === 'done' ? 'Installed'
                : progress.phase === 'failed' ? 'Failed'
                  : progress.phase === 'cancelled' ? 'Cancelled' : 'Installing'}
            </span>
            {progress.total > 0 && (
              <span className="text-[11px] tabular-nums text-neutral-500">
                step {Math.min(progress.completed + 1, progress.total)} of {progress.total}
              </span>
            )}
          </div>
          {progress.message && <p className="mt-1 truncate text-[11px] text-neutral-400">{progress.message}</p>}
          {progress.error && <p className="mt-1 text-[11px] leading-relaxed text-red-300">{progress.error}</p>}
          {progress.total > 0 && (
            <div className="mt-1.5 h-1 overflow-hidden rounded bg-neutral-800">
              <div
                className="h-full bg-sky-500 transition-all"
                style={{
                  width: `${Math.round(((progress.completed + (progress.fraction ?? 0)) / progress.total) * 100)}%`,
                }}
              />
            </div>
          )}
        </section>
      )}

      {failure && (
        <p className="rounded border border-red-900/60 bg-red-950/30 p-2 text-[11px] leading-relaxed text-red-200">
          {failure}
        </p>
      )}

      {report.blocked && (
        <p className="rounded border border-red-900/60 bg-red-950/30 p-2 text-[11px] leading-relaxed text-red-200">
          {report.blocked}
        </p>
      )}

      {/* Actions */}
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        {running ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded bg-neutral-800 px-3 py-1.5 text-neutral-200 hover:bg-neutral-700"
          >
            Cancel
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={plan.complete || Boolean(report.blocked) || (needsLicences && !accepted)}
            className="flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500"
          >
            <Download size={13} />
            {plan.complete ? 'Nothing to install' : `Install (${formatBytes(plan.downloadBytes)})`}
          </button>
        )}
        <button
          type="button"
          onClick={onSkip}
          disabled={running}
          className="rounded px-2 py-1.5 text-neutral-400 underline hover:text-neutral-200 disabled:opacity-40"
        >
          {dismissible ? 'Back to the studio' : 'Continue without generating'}
        </button>
        {!report.fresh && !running && (
          <button
            type="button"
            onClick={onRemove}
            className="ml-auto flex items-center gap-1 rounded px-2 py-1.5 text-[11px] text-neutral-500 hover:bg-red-950/40 hover:text-red-300"
          >
            <Trash2 size={11} /> Remove the stack
          </button>
        )}
      </div>
    </div>
  );
}

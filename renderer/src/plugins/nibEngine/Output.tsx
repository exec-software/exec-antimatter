import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Ban, FileWarning, Loader2, Terminal } from 'lucide-react';
import type { PipelineRun, PipelineState, RunDiagnostic } from '../../../../src/api/engineWorkspace';

/**
 * Build output, and the diagnostics pulled out of it.
 *
 * Diagnostics come first and output second, because the output of an engine build is tens of
 * thousands of lines and the three that matter are the ones a pattern already found. The raw log
 * is still there underneath for when the patterns did not catch it, which is the case the
 * diagnostics list cannot help with.
 */

function DiagnosticRow({ diagnostic, onOpen }: {
  diagnostic: RunDiagnostic;
  onOpen: (file: string, line: number | null) => void;
}) {
  const locatable = diagnostic.file !== null;
  const where = locatable
    ? `${diagnostic.file}${diagnostic.line !== null ? `:${diagnostic.line}` : ''}${diagnostic.column !== null ? `:${diagnostic.column}` : ''}`
    : null;
  const tone = diagnostic.severity === 'error' ? 'text-rose-300' : 'text-amber-300';

  return (
    <li className="border-b border-neutral-800/60 px-2 py-1.5 last:border-b-0">
      <div className="flex items-start gap-2">
        <AlertTriangle size={12} className={`mt-0.5 shrink-0 ${tone}`} />
        <div className="min-w-0 flex-1">
          {where && (
            <button
              type="button"
              onClick={() => onOpen(diagnostic.file!, diagnostic.line)}
              title="Open this file in the editor."
              className="block max-w-full truncate font-mono text-[11px] text-sky-300 hover:underline"
            >
              {where}
            </button>
          )}
          <p className={`break-words text-[11px] ${where ? 'text-neutral-300' : tone}`}>{diagnostic.message}</p>
        </div>
      </div>
    </li>
  );
}

function Log({ run }: { run: PipelineRun }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);

  // Follow the tail while the person is at the bottom, and stop the moment they scroll up —
  // reading an error twelve lines back while the build keeps writing is otherwise impossible.
  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 32;
  };

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [run.output.length]);

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      className="h-full overflow-auto bg-neutral-950 px-2 py-1 font-mono text-[11px] leading-[1.45] text-neutral-300"
    >
      {run.outputTruncated && (
        <p className="mb-1 text-neutral-600">… earlier output dropped; the last {run.output.length} lines are kept.</p>
      )}
      {run.output.length === 0
        ? <p className="text-neutral-600">No output yet.</p>
        : run.output.map((line, index) => (
          // Output lines are not identified by anything but their position, and the ring buffer
          // means position is not stable either; the index is the honest key here.
          // eslint-disable-next-line react/no-array-index-key
          <div key={index} className="whitespace-pre-wrap break-all">{line}</div>
        ))}
    </div>
  );
}

const PHASE: Record<PipelineRun['phase'], { label: string; className: string }> = {
  idle: { label: 'Idle', className: 'text-neutral-400' },
  running: { label: 'Running', className: 'text-sky-300' },
  done: { label: 'Succeeded', className: 'text-emerald-400' },
  failed: { label: 'Failed', className: 'text-rose-400' },
  cancelled: { label: 'Cancelled', className: 'text-amber-400' },
};

export function Output({ pipeline, onCancel, onOpen }: {
  pipeline: PipelineState;
  onCancel: () => void;
  onOpen: (file: string, line: number | null) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const runs = [pipeline.active, ...pipeline.recent].filter((run): run is PipelineRun => run !== null);
  // Follow whatever is running, unless a past run has been picked deliberately.
  const shown = runs.find((run) => run.id === selected) ?? pipeline.active ?? runs[0] ?? null;
  const activeId = pipeline.active?.id ?? null;

  useEffect(() => { if (activeId) setSelected(null); }, [activeId]);

  if (!shown) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-neutral-500">
        <Terminal size={20} className="text-neutral-700" />
        <p>Nothing has been built or run yet.</p>
        <p className="max-w-xs text-[11px] text-neutral-600">
          Output and diagnostics appear here. Runs are kept for this session only.
        </p>
      </div>
    );
  }

  const phase = PHASE[shown.phase];
  const errors = shown.diagnostics.filter((entry) => entry.severity === 'error').length;
  const warnings = shown.diagnostics.length - errors;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-neutral-800 px-2 py-1.5">
        {shown.phase === 'running' && <Loader2 size={13} className="shrink-0 animate-spin text-sky-300" />}
        <select
          value={shown.id}
          onChange={(event) => setSelected(event.target.value)}
          className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-neutral-200
                     focus:border-neutral-500 focus:outline-none"
        >
          {runs.map((run) => (
            <option key={run.id} value={run.id}>
              {run.label} — {PHASE[run.phase].label}
              {run.exitCode !== null && run.exitCode !== 0 ? ` (${run.exitCode})` : ''}
            </option>
          ))}
        </select>
        <span className={`shrink-0 text-[11px] ${phase.className}`}>{phase.label}</span>
        {shown.phase === 'running' && (
          <button
            type="button"
            onClick={onCancel}
            title="Stop this run. A cancelled build leaves a partial output tree behind."
            className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-800/60 bg-rose-900/20 px-1.5 py-0.5
                       text-[11px] text-rose-200 hover:bg-rose-900/40"
          >
            <Ban size={11} />
            Stop
          </button>
        )}
      </div>

      {shown.error && (
        <p className="border-b border-neutral-800 bg-rose-950/20 px-2 py-1 text-[11px] text-rose-200">{shown.error}</p>
      )}

      {shown.diagnostics.length > 0 && (
        <div className="max-h-48 shrink-0 overflow-auto border-b border-neutral-800 bg-neutral-900/40">
          <div className="sticky top-0 flex items-center gap-1.5 bg-neutral-900/95 px-2 py-1 text-[10px] uppercase tracking-wide text-neutral-400">
            <FileWarning size={11} />
            {errors} error{errors === 1 ? '' : 's'}
            {warnings > 0 && <span className="text-amber-400/80">· {warnings} warning{warnings === 1 ? '' : 's'}</span>}
          </div>
          <ul>
            {shown.diagnostics.map((diagnostic, index) => (
              // eslint-disable-next-line react/no-array-index-key
              <DiagnosticRow key={`${diagnostic.file ?? 'none'}-${index}`} diagnostic={diagnostic} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      )}

      <div className="min-h-0 flex-1">
        <Log run={shown} />
      </div>
    </div>
  );
}

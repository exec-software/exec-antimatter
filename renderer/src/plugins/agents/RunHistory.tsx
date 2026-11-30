import { useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, ChevronDown, ChevronRight, Circle } from 'lucide-react';
import type { AgentTaskRun } from '../../types';

/**
 * A schedule's runs.
 *
 * The queue used to keep one `summary`, one `error` and one `carbonId` per task and overwrite
 * all three on every run, so a monitor that had been watching a training job for three days
 * could tell you about its last twenty minutes and nothing else. Progress is a sequence and a
 * single slot cannot hold one; this is the sequence, and every row opens its own transcript.
 */

const relative = (at: number): string => {
  const seconds = (Date.now() - at) / 1000;
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h ago`;
  return new Date(at).toLocaleDateString();
};

const took = (run: AgentTaskRun): string => {
  const seconds = Math.max(0, Math.round((run.finishedAt - run.startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
};

function Mark({ run }: { run: AgentTaskRun }) {
  if (run.error || !run.ok) return <AlertTriangle size={11} className="mt-0.5 shrink-0 text-danger" />;
  if (run.notable) return <Bell size={11} className="mt-0.5 shrink-0 text-accent" />;
  return <CheckCircle2 size={11} className="mt-0.5 shrink-0 text-ink-3" />;
}

/** A compact strip of the last runs, oldest on the left, so a pattern is visible at a glance. */
export function RunStrip({ runs }: { runs: AgentTaskRun[] }) {
  if (!runs.length) return null;
  return (
    <span className="flex items-center gap-0.5">
      {[...runs].slice(0, 24).reverse().map((run) => (
        <span
          key={`${run.startedAt}-${run.finishedAt}`}
          title={`${new Date(run.finishedAt).toLocaleString()} — ${run.note || run.error || run.summary || 'no report'}`}
          className="flex items-center"
        >
          <Circle
            size={6}
            strokeWidth={run.notable || !run.ok ? 3 : 2}
            className={run.error || !run.ok ? 'text-danger' : run.notable ? 'text-accent' : 'text-ink-3/50'}
          />
        </span>
      ))}
    </span>
  );
}

/**
 * One run, expandable to its own transcript.
 *
 * Each run of a schedule writes its own carbon, so the history is readable all the way down
 * rather than only at its newest row. Fetched when opened: a schedule can hold fifty runs and
 * loading fifty transcripts to render a list nobody has opened yet would be absurd.
 */
function Run({ run }: { run: AgentTaskRun }) {
  const [transcript, setTranscript] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const toggle = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (transcript !== null || !run.carbonId) return;
    setLoading(true);
    try {
      const record = await window.electronAPI.agents.runTranscript(run.carbonId);
      setTranscript(record?.markdown ?? 'This run left no readable transcript.');
    } catch (error) {
      setTranscript(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-w-0 flex-1">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={!run.carbonId}
        className="w-full min-w-0 text-left disabled:cursor-default"
        title={run.carbonId ? 'Read this run' : 'This run left no transcript'}
      >
        <span className="block text-[11px] leading-snug text-ink-2">{run.note || run.error || run.summary || 'No report.'}</span>
        <span className="block text-[10px] text-ink-3">
          {relative(run.finishedAt)} · took {took(run)}
          {run.carbonId ? (open ? ' · hide' : ' · read') : ''}
        </span>
      </button>
      {open && (
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded border border-line bg-surface-3 p-2 text-[10px] leading-relaxed text-ink-2">
          {loading ? 'Reading…' : transcript}
        </pre>
      )}
    </div>
  );
}

export function RunHistory({ runs }: { runs: AgentTaskRun[] }) {
  const [open, setOpen] = useState(false);
  if (!runs.length) return <p className="text-[11px] text-ink-3">No runs yet.</p>;

  const shown = open ? runs : runs.slice(0, 3);
  const notable = runs.filter((run) => run.notable).length;
  const failed = runs.filter((run) => !run.ok).length;

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-ink-3 transition hover:text-ink-2"
      >
        {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
        {runs.length} run{runs.length === 1 ? '' : 's'}
        {notable ? ` · ${notable} notable` : ''}
        {failed ? ` · ${failed} failed` : ''}
      </button>
      <ul className="space-y-1">
        {shown.map((run) => (
          <li key={`${run.startedAt}-${run.finishedAt}`} className="flex min-w-0 items-start gap-1.5">
            <Mark run={run} />
            <Run run={run} />
          </li>
        ))}
      </ul>
      {!open && runs.length > 3 && (
        <button type="button" onClick={() => setOpen(true)} className="text-[10px] text-ink-3 transition hover:text-ink-2">
          Show {runs.length - 3} more
        </button>
      )}
    </div>
  );
}

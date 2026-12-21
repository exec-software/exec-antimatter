import { useState } from 'react';
import {
  AlertTriangle, CheckCircle2, CircleDashed, Clock, HelpCircle, Play, Layers, RefreshCw, XCircle,
} from 'lucide-react';
import { describeFreshness, type EngineWorkspace, type EngineTarget, type Freshness, type PipelineStage, type StageState, type TargetState } from '../../../../src/api/engineWorkspace';

/**
 * The stage list: what each step of the build is, and whether it needs to run.
 *
 * This is the part of the panel that earns its place. "Which of these four do I actually have to
 * rebuild" is a question people answer by rebuilding everything, and a 40-minute engine build you
 * did not need is the whole cost of guessing wrong.
 */

const FRESHNESS: Record<Freshness, { icon: typeof CheckCircle2; className: string; label: string }> = {
  fresh: { icon: CheckCircle2, className: 'text-emerald-400', label: 'Up to date' },
  stale: { icon: AlertTriangle, className: 'text-amber-400', label: 'Out of date' },
  missing: { icon: CircleDashed, className: 'text-rose-400', label: 'Never built' },
  unknown: { icon: HelpCircle, className: 'text-neutral-500', label: 'Unknown' },
};

export function FreshnessBadge({ freshness }: { freshness: Freshness }) {
  const { icon: Icon, className, label } = FRESHNESS[freshness];
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${className}`}>
      <Icon size={13} />
      {label}
    </span>
  );
}

function StageOptions({ stage, values, onChange }: {
  stage: PipelineStage;
  values: Record<string, number>;
  onChange: (name: string, value: number) => void;
}) {
  if (stage.options.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3">
      {stage.options.map((option) => (
        <label key={option.name} className="flex items-center gap-1.5 text-[11px] text-neutral-400">
          <span>{option.label}</span>
          <input
            type="number"
            min={option.minimum}
            max={option.maximum}
            value={values[option.name] ?? option.value}
            onChange={(event) => onChange(option.name, Number(event.target.value))}
            className="w-14 rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-right text-neutral-200
                       focus:border-neutral-500 focus:outline-none"
          />
          <span className="text-neutral-600">{option.minimum}–{option.maximum}</span>
        </label>
      ))}
    </div>
  );
}

function StageRow({ workspace, stage, state, disabled, onBuild }: {
  workspace: EngineWorkspace;
  stage: PipelineStage;
  state: StageState | undefined;
  disabled: boolean;
  onBuild: (stageId: string, options: Record<string, number>, includePrerequisites: boolean) => void;
}) {
  const [options, setOptions] = useState<Record<string, number>>(
    () => Object.fromEntries(stage.options.map((option) => [option.name, option.value])),
  );
  const freshness = state?.freshness ?? 'unknown';
  const blocked = state?.blockedBy ?? [];
  const shared = workspace.shared.some((entry) => entry.id === stage.id);

  return (
    <li className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-neutral-100">{stage.label}</span>
            {shared && (
              <span
                className="rounded bg-neutral-800 px-1.5 py-px text-[10px] uppercase tracking-wide text-neutral-400"
                title="Built once and shared by every target in this workspace."
              >
                shared
              </span>
            )}
            <FreshnessBadge freshness={freshness} />
          </div>
          {stage.description && <p className="mt-1 text-xs text-neutral-400">{stage.description}</p>}
          <p className="mt-1 text-[11px] text-neutral-500">{state ? describeFreshness(state) : 'Not evaluated.'}</p>
          {stage.estimate && (
            <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-neutral-500">
              <Clock size={11} />
              {stage.estimate}
            </p>
          )}
          <StageOptions
            stage={stage}
            values={options}
            onChange={(name, value) => setOptions((current) => ({ ...current, [name]: value }))}
          />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onBuild(stage.id, options, false)}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 px-2.5 py-1
                       text-xs text-neutral-100 hover:bg-neutral-700 disabled:opacity-40"
          >
            <Play size={12} />
            Build
          </button>
          {blocked.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onBuild(stage.id, options, true)}
              title={`Runs ${blocked.join(', ')} first, in order.`}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-700/60 bg-amber-900/20 px-2.5 py-1
                         text-xs text-amber-200 hover:bg-amber-900/40 disabled:opacity-40"
            >
              <Layers size={12} />
              With {blocked.length} prerequisite{blocked.length === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </div>
      {blocked.length > 0 && (
        <p className="mt-2 border-t border-neutral-800 pt-2 text-[11px] text-amber-300/80">
          Building this alone would compile against stale output from {blocked.join(' and ')}.
        </p>
      )}
    </li>
  );
}

export function Pipeline({ workspace, target, state, disabled, onBuild, onRefresh }: {
  workspace: EngineWorkspace;
  target: EngineTarget;
  state: TargetState | null;
  disabled: boolean;
  onBuild: (stageId: string, options: Record<string, number>, includePrerequisites: boolean) => void;
  onRefresh: () => void;
}) {
  const byId = new Map((state?.stages ?? []).map((stage) => [stage.stageId, stage]));
  // Shared stages first: the engine is the bottom of the stack and reading it that way matches
  // the order things actually have to happen in.
  const stages = [...workspace.shared, ...target.stages];

  return (
    <section>
      <header className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Pipeline</h3>
        <button
          type="button"
          onClick={onRefresh}
          title="Re-read the manifest and re-check every artifact against its sources."
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
        >
          <RefreshCw size={12} />
          Re-check
        </button>
      </header>
      {stages.length === 0 ? (
        <p className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-3 text-xs text-neutral-500">
          This target declares no build stages.
        </p>
      ) : (
        <ul className="space-y-2">
          {stages.map((stage) => (
            <StageRow
              key={stage.id}
              workspace={workspace}
              stage={stage}
              state={byId.get(stage.id)}
              disabled={disabled}
              onBuild={onBuild}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function VersionStrip({ state, target, disabled, onCheck }: {
  state: TargetState | null;
  target: EngineTarget;
  disabled: boolean;
  onCheck: () => void;
}) {
  const version = state?.version;
  const gate = version?.gate ?? 'unknown';
  const Icon = gate === 'pass' ? CheckCircle2 : gate === 'fail' ? XCircle : HelpCircle;
  const tone = gate === 'pass' ? 'text-emerald-400' : gate === 'fail' ? 'text-rose-400' : 'text-neutral-500';

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-neutral-800 bg-neutral-900/40 px-3 py-2">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-neutral-400">Version</span>
          <span className="font-mono text-sm text-neutral-100">{version?.version ?? '—'}</span>
        </div>
        <p className={`mt-0.5 flex items-center gap-1 text-[11px] ${tone}`}>
          <Icon size={11} />
          <span className="truncate">{version?.detail ?? 'Not checked yet.'}</span>
        </p>
      </div>
      {target.versionGate && (
        <button
          type="button"
          disabled={disabled}
          onClick={onCheck}
          title="Runs this target's version gate. The build scripts enforce it too; finding out here is cheaper."
          className="shrink-0 rounded-md border border-neutral-700 bg-neutral-800 px-2.5 py-1 text-xs text-neutral-100
                     hover:bg-neutral-700 disabled:opacity-40"
        >
          Check gate
        </button>
      )}
    </div>
  );
}

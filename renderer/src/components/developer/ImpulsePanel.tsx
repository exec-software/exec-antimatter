import { useEffect, useState } from 'react';
import type {
  DriveReading,
  ImpulseJournalEntry,
  ImpulseLoopState,
  ImpulseSettings,
  ProviderConfig,
} from '../../types';

/**
 * The impulse loop's controls, and the only honest view of what it has been doing.
 *
 * Three switches rather than one, in ascending order of what they cost to be wrong about: run at
 * all, queue work, interrupt me. They are separate controls because they are separate decisions,
 * and because a person turning this on for the first time should be able to find out whether its
 * judgement is worth anything before it is given a way to act on it.
 *
 * Below them is the journal. That is the actual deliverable of the feature: the entries where a
 * model was consulted and the answer was "do nothing" are the only evidence that the gate has
 * judgement rather than a coin, so they are shown as prominently as the ones where it acted.
 */

const DRIVE_LABEL: Record<DriveReading['id'], string> = {
  vigilance: 'Vigilance',
  curiosity: 'Curiosity',
  diligence: 'Diligence',
  company: 'Company',
  rest: 'Rest',
};

const ACTION_STYLE: Record<ImpulseJournalEntry['action'], string> = {
  sleep: 'text-ink-3',
  note: 'text-ink-2',
  act: 'text-accent',
  speak: 'text-warning',
};

const ago = (at: number, now: number): string => {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
};

function Switch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange(next: boolean): void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 py-1">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="text-xs text-ink">{label}</span>
        <span className="block text-[11px] leading-4 text-ink-3">{hint}</span>
      </span>
    </label>
  );
}

function Drives({ drives }: { drives: DriveReading[] }) {
  return (
    <div className="mt-3 grid grid-cols-5 gap-2">
      {drives.map((drive) => (
        <div key={drive.id}>
          <div className="h-16 w-full rounded bg-surface-2" title={`${drive.level.toFixed(2)}`}>
            <div
              className={`w-full rounded-b ${drive.id === 'rest' ? 'bg-ink-3' : 'bg-accent'}`}
              // The bar grows from the bottom, so a glance reads as five levels rather than
              // five numbers. `rest` is the odd one out in colour because it subtracts.
              style={{ height: `${Math.round(Math.min(1, Math.max(0, drive.level)) * 100)}%`, marginTop: `${100 - Math.round(Math.min(1, Math.max(0, drive.level)) * 100)}%` }}
            />
          </div>
          <div className="mt-1 text-[10px] leading-3 text-ink-3">{DRIVE_LABEL[drive.id]}</div>
        </div>
      ))}
    </div>
  );
}

export function ImpulsePanel({
  value,
  sources,
  onChange,
  disabled,
}: {
  value: ImpulseSettings;
  sources: ProviderConfig[];
  onChange(next: ImpulseSettings): void;
  disabled?: boolean;
}) {
  const [state, setState] = useState<ImpulseLoopState | null>(null);
  const [entries, setEntries] = useState<ImpulseJournalEntry[]>([]);
  const [counters, setCounters] = useState<{ quietTicks: number; overflowed: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();
  const availableSources = sources.filter((source) => source.models.length > 0);
  const selectedSource = availableSources.find((source) => source.id === value.gateProvider);
  const selectedModel = selectedSource?.models.find((model) => model.id === value.gateModel);

  const refresh = () => {
    const api = window.electronAPI.impulse;
    if (!api) return;
    void api.state().then(setState).catch(() => setState(null));
    void api.journal(25).then(setEntries).catch(() => setEntries([]));
    void api.counters().then(setCounters).catch(() => setCounters(null));
  };

  useEffect(() => {
    refresh();
    // Polled rather than subscribed, like the vitals panel: a page that is closed stops asking,
    // which leaves nothing to unregister and no listener outliving the view.
    const timer = window.setInterval(refresh, 5_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.enabled]);

  const beat = () => {
    setBusy(true);
    void window.electronAPI.impulse
      ?.tick()
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
        refresh();
      });
  };

  return (
    <div className="rounded border border-edge bg-surface p-3">
      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] text-ink-3">
          Impulse source
          <select
            value={selectedSource?.id ?? ''}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, gateProvider: event.target.value || null, gateModel: null })}
            className="mt-1 block w-full rounded border border-edge bg-surface-2 px-2 py-1 text-xs text-ink"
          >
            <option value="">Choose source</option>
            {availableSources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-ink-3">
          Impulse model
          <select
            value={selectedModel?.id ?? ''}
            disabled={disabled || !selectedSource}
            onChange={(event) => onChange({ ...value, gateModel: event.target.value || null })}
            className="mt-1 block w-full rounded border border-edge bg-surface-2 px-2 py-1 text-xs text-ink"
          >
            <option value="">Choose model</option>
            {selectedSource?.models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
          </select>
        </label>
        <p className="text-[11px] text-ink-3 sm:col-span-2">
          Choose a small model at an already running endpoint separate from chat.
        </p>
      </div>
      <Switch
        label="Run the impulse loop"
        hint="A heartbeat that senses this machine and decides for itself whether anything is worth doing. On its own it can only write in its journal."
        checked={value.enabled}
        disabled={disabled || (!value.enabled && !selectedModel)}
        onChange={(enabled) => onChange({ ...value, enabled })}
      />
      <Switch
        label="May queue work"
        hint={
          value.actAgentId
            ? `Hands bounded jobs to the "${value.actAgentId}" agent, up to ${value.budget.actsPerHour} an hour.`
            : 'Nominate an agent below first — without one, work is refused and recorded as a note.'
        }
        checked={value.mayAct}
        disabled={disabled || !value.enabled}
        onChange={(mayAct) => onChange({ ...value, mayAct })}
      />
      <Switch
        label="May interrupt me"
        hint={`Sends a desktop notification when it judges you would want one, up to ${value.budget.speechPerHour} an hour. It never writes into a conversation.`}
        checked={value.maySpeak}
        disabled={disabled || !value.enabled}
        onChange={(maySpeak) => onChange({ ...value, maySpeak })}
      />

      <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-edge pt-3">
        <label className="text-[11px] text-ink-3">
          Heartbeat
          <input
            type="number"
            min={15}
            max={3600}
            value={value.tickSeconds}
            disabled={disabled || !value.enabled}
            onChange={(event) => onChange({ ...value, tickSeconds: Number(event.target.value) || 60 })}
            className="ml-2 w-20 rounded border border-edge bg-surface-2 px-1 py-0.5 text-xs text-ink"
          />
          <span className="ml-1">s</span>
        </label>
        <label className="text-[11px] text-ink-3">
          Thoughts/hour
          <input
            type="number"
            min={0}
            max={240}
            value={value.budget.deliberationsPerHour}
            disabled={disabled || !value.enabled}
            onChange={(event) =>
              onChange({
                ...value,
                budget: { ...value.budget, deliberationsPerHour: Number(event.target.value) || 0 },
              })
            }
            className="ml-2 w-20 rounded border border-edge bg-surface-2 px-1 py-0.5 text-xs text-ink"
          />
        </label>
        <label className="text-[11px] text-ink-3">
          Agent for its work
          <input
            type="text"
            placeholder="none"
            value={value.actAgentId ?? ''}
            disabled={disabled || !value.enabled}
            onChange={(event) => onChange({ ...value, actAgentId: event.target.value.trim() || null })}
            className="ml-2 w-40 rounded border border-edge bg-surface-2 px-1 py-0.5 text-xs text-ink"
          />
        </label>
      </div>

      {value.enabled && state && (
        <div className="mt-3 border-t border-edge pt-3">
          <div className="flex items-center justify-between text-[11px] text-ink-3">
            <span>
              {state.running ? 'Awake' : 'Idle'}
              {state.lastTickAt ? ` · last beat ${ago(state.lastTickAt, now)}` : ''}
              {` · ${state.spend.deliberations}/${value.budget.deliberationsPerHour} thoughts this hour`}
              {counters ? ` · ${counters.quietTicks} quiet beats` : ''}
            </span>
            <button
              type="button"
              onClick={beat}
              disabled={busy || disabled || !selectedModel}
              className="rounded border border-edge px-2 py-0.5 text-[11px] text-ink-2 hover:bg-surface-2 disabled:opacity-50"
            >
              {busy ? 'Thinking…' : 'Beat now'}
            </button>
          </div>

          <Drives drives={state.drives} />

          {/* Why the last beat did not reach a model, which on an idle machine is every beat. */}
          {state.lastGate && <p className="mt-2 text-[11px] text-ink-3">Gate: {state.lastGate}</p>}
          {state.error && <p className="mt-1 text-[11px] text-danger">{state.error}</p>}

          {state.pending.length > 0 && (
            <div className="mt-2">
              <div className="text-[11px] font-medium text-ink-2">On the bus</div>
              {state.pending.map((row) => (
                <div key={row.key} className="text-[11px] text-ink-3">
                  {row.summary} <span className="opacity-60">({row.key})</span>
                </div>
              ))}
            </div>
          )}

          {state.workingSet.length > 0 && (
            <div className="mt-2">
              <div className="text-[11px] font-medium text-ink-2">Carrying</div>
              {state.workingSet.map((concern) => (
                <div key={concern.id} className="text-[11px] text-ink-3">
                  {concern.text} <span className="opacity-60">· seen {concern.visits}×</span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-3">
            <div className="text-[11px] font-medium text-ink-2">Decisions</div>
            {entries.length === 0 ? (
              <p className="text-[11px] text-ink-3">Nothing yet. A quiet beat is not recorded here.</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {entries.map((entry) => (
                  <li key={entry.id} className="text-[11px] leading-4">
                    <span className="text-ink-3">{ago(entry.at, now)}</span>{' '}
                    <span className={ACTION_STYLE[entry.action]}>{entry.action}</span>
                    {entry.intended && entry.intended !== entry.action && (
                      <span className="text-ink-3"> (wanted to {entry.intended})</span>
                    )}
                    <span className="text-ink-2"> — {entry.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

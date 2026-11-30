import type { FormState, Mode } from './scheduleForm';
import { WEEKDAYS, explain, toSpec } from './scheduleForm';

/**
 * The schedule picker.
 *
 * It replaces a single box labelled "Repeat (minutes)", which could say one of the four things
 * the scheduler understands and gave no sign that the rest existed. The sentence underneath is
 * the important part: the two interval anchors look identical in a form and behave differently
 * for weeks, so the form says which one it is about to build before anything is created.
 */

const field =
  'w-full rounded-md border border-line bg-surface-3 px-2 py-1.5 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none';
const label = 'mb-1 block text-[10px] font-medium uppercase tracking-wide text-ink-3';

const MODES: { id: Mode; label: string }[] = [
  { id: 'interval', label: 'Repeat' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'cron', label: 'Cron' },
  { id: 'once', label: 'Once' },
];

export function SchedulePicker({ form, onChange }: { form: FormState; onChange(next: FormState): void }) {
  const set = (patch: Partial<FormState>) => onChange({ ...form, ...patch });
  const invalid = 'error' in toSpec(form);

  return (
    <div className="space-y-2">
      <div>
        <label className={label}>When</label>
        <div className="flex flex-wrap gap-1">
          {MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => set({ mode: mode.id })}
              className={`rounded-md border px-2 py-1 text-[11px] transition ${
                form.mode === mode.id
                  ? 'border-primary/60 bg-primary/10 text-ink'
                  : 'border-line text-ink-3 hover:border-primary/40 hover:text-ink-2'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      {form.mode === 'interval' && (
        <div className="space-y-2">
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <div className="min-w-0">
              <label className={label}>Every</label>
              <input
                value={form.count}
                onChange={(event) => set({ count: event.target.value.replace(/[^0-9]/g, '') })}
                className={field}
                placeholder="30"
              />
            </div>
            <div className="min-w-0">
              <label className={label}>Unit</label>
              <select value={form.unit} onChange={(event) => set({ unit: event.target.value as FormState['unit'] })} className={field}>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
            </div>
          </div>
          <label className="flex items-start gap-1.5 text-[11px] text-ink-2">
            <input
              type="checkbox"
              checked={form.onTheClock}
              onChange={(event) => set({ onTheClock: event.target.checked })}
              className="mt-0.5"
            />
            <span>Keep to the clock rather than waiting after each run</span>
          </label>
        </div>
      )}

      {(form.mode === 'daily' || form.mode === 'weekly') && (
        <div className="grid min-w-0 grid-cols-2 gap-2">
          {form.mode === 'weekly' && (
            <div className="min-w-0">
              <label className={label}>Day</label>
              <select value={form.weekday} onChange={(event) => set({ weekday: Number(event.target.value) })} className={field}>
                {WEEKDAYS.map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="min-w-0">
            <label className={label}>At</label>
            <input type="time" value={form.time} onChange={(event) => set({ time: event.target.value })} className={field} />
          </div>
        </div>
      )}

      {form.mode === 'cron' && (
        <div>
          <label className={label}>Cron (minute hour day month weekday)</label>
          <input
            value={form.cron}
            onChange={(event) => set({ cron: event.target.value })}
            className={`${field} font-mono`}
            placeholder="0 */4 * * *"
            spellCheck={false}
          />
        </div>
      )}

      {form.mode === 'once' && (
        <div>
          <label className={label}>At</label>
          <input type="datetime-local" value={form.at} onChange={(event) => set({ at: event.target.value })} className={field} />
        </div>
      )}

      <p className={`text-[11px] leading-relaxed ${invalid ? 'text-danger' : 'text-ink-3'}`}>{explain(form)}</p>
    </div>
  );
}

/** Who hears about a run, and when. */
export function NotifyPicker({ value, onChange }: { value: string; onChange(next: 'always' | 'notable' | 'never'): void }) {
  return (
    <div>
      <label className={label}>Tell me</label>
      <select value={value} onChange={(event) => onChange(event.target.value as 'always' | 'notable' | 'never')} className={field}>
        <option value="notable">When a run finds something worth knowing</option>
        <option value="always">After every run</option>
        <option value="never">Never — I will check the history</option>
      </select>
      <p className="mt-1 text-[10px] leading-relaxed text-ink-3">
        {value === 'notable'
          ? 'Each run decides, and says so in its own report. A failed run always reaches you.'
          : value === 'always'
            ? 'Every result interrupts you, including the quiet ones.'
            : 'Nothing interrupts you, not even a failure. Results are kept in the task’s history.'}
      </p>
    </div>
  );
}

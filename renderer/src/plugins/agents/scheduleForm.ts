import type { AgentScheduleSpec } from '../../types';

/**
 * The schedule builder's state, and how it becomes a spec.
 *
 * Kept out of the panel because this is where the awkwardness lives. The old form was one text
 * box labelled "Repeat (minutes)", which could express exactly one of the four shapes the
 * scheduler now supports and gave no hint that the others existed. A picker needs to offer the
 * common cases by name while still letting somebody paste a crontab line, and it needs to say
 * what it will do before anything is created -- a schedule you got wrong runs quietly for a week.
 */

export type Mode = 'interval' | 'daily' | 'weekly' | 'cron' | 'once';

export interface FormState {
  mode: Mode;
  /** `interval`: how many of `unit`. */
  count: string;
  unit: 'minutes' | 'hours' | 'days';
  /** `interval`: whether the clock or the end of the last run sets the next one. */
  onTheClock: boolean;
  /** `daily` and `weekly`: wall-clock time as HH:MM. */
  time: string;
  /** `weekly`: 0 is Sunday. */
  weekday: number;
  /** `cron`: five fields, as typed. */
  cron: string;
  /** `once`: a local datetime-local value. */
  at: string;
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const INITIAL: FormState = {
  mode: 'interval',
  count: '30',
  unit: 'minutes',
  onTheClock: false,
  time: '09:00',
  weekday: 1,
  cron: '0 9 * * *',
  at: '',
};

const MINUTES_PER: Record<FormState['unit'], number> = { minutes: 1, hours: 60, days: 1440 };

/** The spec this form describes, or the reason it does not describe one yet. */
export function toSpec(form: FormState): { spec: AgentScheduleSpec } | { error: string } {
  if (form.mode === 'interval') {
    const count = Number(form.count);
    if (!Number.isSafeInteger(count) || count < 1) return { error: 'Give a whole number of ' + form.unit + '.' };
    const minutes = count * MINUTES_PER[form.unit];
    if (minutes > 525_600) return { error: 'The longest interval is a year.' };
    return { spec: { kind: 'interval', minutes, anchor: form.onTheClock ? 'clock' : 'completion' } };
  }

  if (form.mode === 'daily' || form.mode === 'weekly') {
    const parsed = /^(\d{1,2}):(\d{2})$/.exec(form.time.trim());
    if (!parsed) return { error: 'Give a time as HH:MM.' };
    const hour = Number(parsed[1]);
    const minute = Number(parsed[2]);
    if (hour > 23 || minute > 59) return { error: 'Give a time between 00:00 and 23:59.' };
    const day = form.mode === 'weekly' ? String(form.weekday) : '*';
    return { spec: { kind: 'cron', expression: `${minute} ${hour} * * ${day}` } };
  }

  if (form.mode === 'cron') {
    const expression = form.cron.trim();
    if (!expression) return { error: 'Give a five-field cron expression.' };
    if (expression.split(/\s+/).length !== 5 && !expression.startsWith('@')) {
      return { error: 'A cron expression has five fields: minute hour day-of-month month day-of-week.' };
    }
    return { spec: { kind: 'cron', expression } };
  }

  if (!form.at) return { error: 'Choose when it should run.' };
  const at = new Date(form.at).getTime();
  if (!Number.isFinite(at)) return { error: 'That is not a time.' };
  return { spec: { kind: 'once', at } };
}

/**
 * What this schedule will actually do, in a sentence.
 *
 * Shown under the picker before anything is created, because the difference between the two
 * interval anchors is invisible in the form and expensive to get wrong: one of them keeps the
 * time of day and one of them slides.
 */
export function explain(form: FormState): string {
  const result = toSpec(form);
  if ('error' in result) return result.error;
  const spec = result.spec;

  if (spec.kind === 'once') return `Runs once, on ${new Date(spec.at).toLocaleString()}, then finishes.`;
  if (spec.kind === 'cron') {
    return `Runs on cron "${spec.expression}", in this computer's local time.`;
  }
  const every = spec.minutes % 1440 === 0
    ? `${spec.minutes / 1440} day(s)`
    : spec.minutes % 60 === 0
      ? `${spec.minutes / 60} hour(s)`
      : `${spec.minutes} minute(s)`;
  return spec.anchor === 'clock'
    ? `Runs every ${every} on a fixed grid, so the time of day stays put. A run that overruns its slot starts the next one as soon as it can.`
    : `Runs ${every} after each run finishes, so two runs never overlap. The time of day drifts later by however long each run takes.`;
}

/** The form that describes an existing task, so editing one starts where it is. */
export function fromSpec(spec: AgentScheduleSpec | null | undefined): FormState {
  if (!spec) return INITIAL;
  if (spec.kind === 'once') {
    const at = new Date(spec.at);
    const local = new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    return { ...INITIAL, mode: 'once', at: local };
  }
  if (spec.kind === 'interval') {
    const unit = spec.minutes % 1440 === 0 ? 'days' : spec.minutes % 60 === 0 ? 'hours' : 'minutes';
    return {
      ...INITIAL,
      mode: 'interval',
      count: String(spec.minutes / MINUTES_PER[unit]),
      unit,
      onTheClock: spec.anchor === 'clock',
    };
  }
  // A cron expression that came from the daily or weekly presets is shown in that form again, so
  // editing "daily at 09:00" does not present the person with a crontab line they did not write.
  const simple = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/.exec(spec.expression.trim());
  if (simple) {
    const time = `${String(Number(simple[2])).padStart(2, '0')}:${String(Number(simple[1])).padStart(2, '0')}`;
    return simple[3] === '*'
      ? { ...INITIAL, mode: 'daily', time }
      : { ...INITIAL, mode: 'weekly', time, weekday: Number(simple[3]) };
  }
  return { ...INITIAL, mode: 'cron', cron: spec.expression };
}

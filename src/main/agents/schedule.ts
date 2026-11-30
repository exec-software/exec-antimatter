/**
 * When a repeating task runs next.
 *
 * The queue used to hold one spec, `every Nm`, and compute the next run as
 * `finishedAt + N`. For a monitor that is the right rule and not an accident: a run that takes
 * six minutes should not be followed immediately by the next one, and two runs of the same
 * monitor must never overlap. But it cannot say "every weekday at 09:00", because its anchor is
 * the end of the last run rather than the clock, so a 30-minute monitor started at 12:00 drifts
 * to 12:36, 13:12, 13:49 and by the next morning fires at no particular time at all.
 *
 * So there are three kinds, and the drift is a property you choose rather than one you inherit:
 *
 *   interval/completion — N minutes after the last run ended. Monitors. Never overlaps, drifts.
 *   interval/clock      — every N minutes on a fixed grid. Does not drift; a long run can mean
 *                         the next slot is already past, in which case it goes at once.
 *   cron                — a five-field expression, evaluated in local time.
 *   once                — a single moment, then done.
 *
 * `daily at 09:00` and `weekdays at 18:30` are cron expressions rather than their own kinds,
 * because one evaluator with tests beats three that nearly agree.
 */

/** Minutes in a year, the longest interval worth allowing. */
const MAX_INTERVAL_MINUTES = 525_600;

export type ScheduleSpec =
  | { kind: 'interval'; minutes: number; anchor: 'completion' | 'clock' }
  | { kind: 'cron'; expression: string }
  | { kind: 'once'; at: number };

export interface DueContext {
  /** Now, as epoch milliseconds. */
  now: number;
  /** When this task's last run ended, if it has ever run. */
  finishedAt?: number | null;
  /** When the task was created. The fixed grid for `interval/clock` is anchored to it. */
  createdAt: number;
}

/* ---- cron ------------------------------------------------------------------------------- */

interface CronFields {
  minute: Set<number>;
  hour: Set<number>;
  dayOfMonth: Set<number>;
  month: Set<number>;
  dayOfWeek: Set<number>;
  /** A cron with both day fields restricted matches either, which is cron's own rule. */
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

const RANGES: Record<string, [number, number]> = {
  minute: [0, 59],
  hour: [0, 23],
  dayOfMonth: [1, 31],
  month: [1, 12],
  dayOfWeek: [0, 6],
};

const NAMED: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const nameToNumber = (field: string, token: string): string => {
  const lower = token.toLowerCase();
  if (field === 'month') {
    const index = MONTH_NAMES.indexOf(lower);
    if (index >= 0) return String(index + 1);
  }
  if (field === 'dayOfWeek') {
    const index = DAY_NAMES.indexOf(lower);
    if (index >= 0) return String(index);
  }
  return token;
};

/** One cron field to the set of values it matches. Supports `*`, `a`, `a-b`, lists and `/step`. */
function parseField(field: keyof typeof RANGES, raw: string): { values: Set<number>; restricted: boolean } {
  const [min, max] = RANGES[field];
  const values = new Set<number>();
  let restricted = false;

  for (const part of raw.split(',')) {
    const piece = part.trim();
    if (!piece) throw new Error(`Empty value in the ${field} field.`);

    const [spec, stepText] = piece.split('/');
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error(`"${piece}" has a step that is not a whole number above zero.`);

    let low: number;
    let high: number;
    if (spec === '*') {
      low = min;
      high = max;
    } else {
      restricted = true;
      const bounds = spec.split('-').map((token) => Number(nameToNumber(field, token.trim())));
      if (bounds.some((value) => !Number.isInteger(value))) throw new Error(`"${piece}" is not a number or range in the ${field} field.`);
      low = bounds[0];
      high = bounds.length > 1 ? bounds[1] : bounds[0];
      // Sunday is both 0 and 7 in common cron dialects.
      if (field === 'dayOfWeek') {
        if (low === 7) low = 0;
        if (high === 7) high = 0;
      }
      if (bounds.length > 2) throw new Error(`"${piece}" has more than one dash.`);
    }

    if (low < min || high > max || (spec !== '*' && low > high)) {
      throw new Error(`"${piece}" is outside ${min}-${max} for the ${field} field.`);
    }
    if (stepText !== undefined && spec !== '*' && !spec.includes('-')) {
      // `5/15` means "from 5 to the end of the field", which is how cron reads a bare start.
      high = max;
    }
    for (let value = low; value <= high; value += step) values.add(value);
  }

  if (!values.size) throw new Error(`The ${field} field matches nothing.`);
  return { values, restricted };
}

export function parseCron(expression: string): CronFields {
  const text = expression.trim().toLowerCase();
  const normalised = NAMED[text] ?? text;
  const parts = normalised.split(/\s+/).filter(Boolean);
  if (parts.length !== 5) {
    throw new Error('A cron expression has five fields: minute hour day-of-month month day-of-week.');
  }
  const minute = parseField('minute', parts[0]);
  const hour = parseField('hour', parts[1]);
  const dayOfMonth = parseField('dayOfMonth', parts[2]);
  const month = parseField('month', parts[3]);
  const dayOfWeek = parseField('dayOfWeek', parts[4]);
  return {
    minute: minute.values,
    hour: hour.values,
    dayOfMonth: dayOfMonth.values,
    month: month.values,
    dayOfWeek: dayOfWeek.values,
    dayOfMonthRestricted: dayOfMonth.restricted,
    dayOfWeekRestricted: dayOfWeek.restricted,
  };
}

/** How far ahead to look for a cron match before calling the expression unsatisfiable. */
const CRON_HORIZON_MINUTES = 366 * 24 * 60 + 60;

/**
 * The first minute strictly after `after` that the expression matches, in local time.
 *
 * Minute by minute rather than by arithmetic, because local time is not a number line: a
 * spring-forward skips an hour and an autumn-back repeats one, and `Date` already knows the rules
 * for both. The horizon is a little over a year, which covers `0 0 29 2 *` landing on a leap day.
 */
export function nextCron(expression: string, after: number): number | null {
  const fields = parseCron(expression);
  const cursor = new Date(after);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  for (let step = 0; step < CRON_HORIZON_MINUTES; step += 1) {
    if (
      fields.minute.has(cursor.getMinutes()) &&
      fields.hour.has(cursor.getHours()) &&
      fields.month.has(cursor.getMonth() + 1) &&
      matchesDay(fields, cursor)
    ) {
      return cursor.getTime();
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

/**
 * Cron's day rule, which is not an `and`.
 *
 * With both day fields restricted the expression matches either one: `0 9 1 * 1` is the first of
 * the month *and* every Monday, not Mondays that fall on the first. Vixie cron behaves this way
 * and every expression people bring from a crontab assumes it.
 */
function matchesDay(fields: CronFields, when: Date): boolean {
  const dom = fields.dayOfMonth.has(when.getDate());
  const dow = fields.dayOfWeek.has(when.getDay());
  if (fields.dayOfMonthRestricted && fields.dayOfWeekRestricted) return dom || dow;
  if (fields.dayOfMonthRestricted) return dom;
  if (fields.dayOfWeekRestricted) return dow;
  return true;
}

/* ---- specs ------------------------------------------------------------------------------ */

export function validate(spec: ScheduleSpec): void {
  if (spec.kind === 'interval') {
    if (!Number.isSafeInteger(spec.minutes) || spec.minutes < 1 || spec.minutes > MAX_INTERVAL_MINUTES) {
      throw new Error('A repeat interval must be a whole number from 1 to 525,600 minutes.');
    }
    if (spec.anchor !== 'completion' && spec.anchor !== 'clock') {
      throw new Error('An interval is anchored to "completion" or to "clock".');
    }
    return;
  }
  if (spec.kind === 'cron') {
    parseCron(spec.expression);
    if (nextCron(spec.expression, Date.now()) === null) {
      throw new Error(`"${spec.expression}" never comes due.`);
    }
    return;
  }
  if (spec.kind === 'once') {
    if (!Number.isFinite(spec.at)) throw new Error('A one-off schedule needs a time.');
    return;
  }
  throw new Error(`Unknown schedule kind: ${(spec as { kind: string }).kind}`);
}

/**
 * When this task should next be claimed, or null when it is finished for good.
 *
 * Called both at creation (no `finishedAt`) and after each run settles.
 */
export function nextDue(spec: ScheduleSpec, context: DueContext): number | null {
  const { now, createdAt } = context;
  const finishedAt = context.finishedAt ?? null;

  if (spec.kind === 'once') return finishedAt === null ? spec.at : null;

  if (spec.kind === 'cron') return nextCron(spec.expression, Math.max(now, finishedAt ?? now));

  const period = spec.minutes * 60_000;
  if (spec.anchor === 'completion') return finishedAt === null ? now : finishedAt + period;

  // A fixed grid anchored to creation, so the slots are the same whatever a run costs. When a run
  // overran its slot the next one is already behind us, and returning it unchanged makes the task
  // immediately due -- which is the honest answer for a monitor that fell behind.
  const elapsed = Math.max(0, now - createdAt);
  const slots = Math.floor(elapsed / period) + 1;
  return createdAt + slots * period;
}

/* ---- human text -------------------------------------------------------------------------- */

const pad = (value: number): string => String(value).padStart(2, '0');

/** A short label for a row in the queue. Not reparsed: `parse` reads what people type. */
export function describe(spec: ScheduleSpec): string {
  if (spec.kind === 'once') return `once at ${new Date(spec.at).toLocaleString()}`;
  if (spec.kind === 'cron') return `cron ${spec.expression}`;
  const unit = spec.minutes === 1 ? 'minute' : 'minutes';
  const every = spec.minutes % 60 === 0 && spec.minutes >= 60
    ? `every ${spec.minutes / 60} ${spec.minutes === 60 ? 'hour' : 'hours'}`
    : `every ${spec.minutes} ${unit}`;
  return spec.anchor === 'clock' ? `${every} on the clock` : every;
}

/**
 * Reads what a person or a model wrote.
 *
 * Accepts the stored `every Nm` form so rows written by older builds keep working, the shapes
 * the model is told to use, and a bare cron expression. Anything else is refused by name rather
 * than guessed at, because a schedule silently parsed as something else runs for weeks before
 * anybody notices.
 */
export function parse(text: string): ScheduleSpec {
  const input = text.trim().toLowerCase();
  if (!input) throw new Error('A schedule needs a value.');

  const stored = /^every (\d+)m$/.exec(input);
  if (stored) return { kind: 'interval', minutes: Number(stored[1]), anchor: 'completion' };

  const every = /^every\s+(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b(.*)$/.exec(input);
  if (every) {
    const count = Number(every[1]);
    const unit = every[2];
    const rest = every[3].trim();
    const minutes = unit.startsWith('d') ? count * 1440 : unit.startsWith('h') ? count * 60 : count;
    const anchor = /\bon the clock\b|\bclock\b/.test(rest) ? 'clock' : 'completion';
    const spec: ScheduleSpec = { kind: 'interval', minutes, anchor };
    validate(spec);
    return spec;
  }

  const daily = /^(?:daily|every day)\s+at\s+(\d{1,2}):(\d{2})$/.exec(input);
  if (daily) return asCron(`${Number(daily[2])} ${Number(daily[1])} * * *`);

  const weekdays = /^(?:weekdays|every weekday)\s+at\s+(\d{1,2}):(\d{2})$/.exec(input);
  if (weekdays) return asCron(`${Number(weekdays[2])} ${Number(weekdays[1])} * * 1-5`);

  const weekly = new RegExp(`^(?:every\\s+)?(${DAY_NAMES.join('|')})[a-z]*\\s+at\\s+(\\d{1,2}):(\\d{2})$`).exec(input);
  if (weekly) return asCron(`${Number(weekly[3])} ${Number(weekly[2])} * * ${DAY_NAMES.indexOf(weekly[1])}`);

  if (input.startsWith('@') || input.split(/\s+/).length === 5) return asCron(input);

  throw new Error(
    `Could not read "${text}" as a schedule. Use "every 30 minutes", "every 2 hours on the clock", ` +
      '"daily at 09:00", "weekdays at 18:30", "monday at 07:15", or a five-field cron expression.'
  );
}

function asCron(expression: string): ScheduleSpec {
  const spec: ScheduleSpec = { kind: 'cron', expression };
  validate(spec);
  return spec;
}

/** Reads the `schedule` string rows carried before specs were stored. */
export function fromLegacy(schedule: string | null): ScheduleSpec | null {
  if (!schedule) return null;
  try {
    return parse(schedule);
  } catch {
    return null;
  }
}

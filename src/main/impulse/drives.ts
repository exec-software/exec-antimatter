import {
  type DriveId,
  type DriveReading,
  type Impulse,
  type ImpulseBudget,
  type ImpulseConcern,
  type ImpulseKind,
} from '../../api/impulse';

/**
 * Drives, and the gate that decides whether a tick is worth a model.
 *
 * This file is the whole economic argument for the feature. `BEHOLDD_PARALLEL=1` means one slot:
 * a heartbeat that calls a model every minute does not run alongside the person's chat, it queues
 * in front of it. So the common path through a tick must not reach inference at all, and deciding
 * that cannot itself be a model call. Everything here is arithmetic over numbers that were
 * already being sampled for other reasons.
 *
 * A drive is a level between 0 and 1 that impulses push up and time pulls down. They exist
 * because raw impulse weights are not enough on their own: the same reading means something
 * different depending on how long it has been true and what else has been happening. A GPU at
 * 85°C once is noise; a GPU at 85°C for twenty minutes while three tasks failed is a situation,
 * and the only difference between those two is state that persists between ticks.
 *
 * `rest` runs the other way and is the most important one. It rises with spend and falls with
 * idleness, and it is subtracted from everything else. Without it the loop behaves identically at
 * one deliberation and at nineteen and then stops dead at twenty; with it, having just thought
 * makes thinking again less likely, which is the shape restraint actually has — and it is also
 * what keeps a busy afternoon from exhausting the hour's budget in its first four minutes.
 */

export interface DriveDefinition {
  id: DriveId;
  /** Shown in the panel, and in the deliberation prompt. */
  description: string;
  /**
   * Fraction of the current level shed per minute with nothing feeding it.
   *
   * Exponential rather than linear so nothing ever reaches exactly zero and crosses back and
   * forth over a threshold on rounding. A drive at 0.9 with a 0.2 rate is at 0.29 an hour later.
   */
  decayPerMinute: number;
  /** How much of the level one satisfying verdict removes. */
  satiation: number;
  /** Below this, this drive cannot carry a tick on its own. */
  threshold: number;
}

/**
 * Which drive an impulse feeds.
 *
 * One kind feeds exactly one drive, which is a simplification with a reason: a mapping where
 * everything feeds everything produces drive levels that move together, and drives that move
 * together are one drive with five names. The asymmetries here are the useful part — nothing
 * except the clock makes it lonely, and nothing except its own spending makes it tired.
 */
export const FEEDS: Record<ImpulseKind, DriveId> = {
  clock: 'company',
  vitals: 'vigilance',
  task: 'diligence',
  workspace: 'curiosity',
  message: 'curiosity',
  /** An outside caller asked for attention, which is the strongest claim on it there is. */
  external: 'vigilance',
  self: 'diligence',
};

export const DRIVES: DriveDefinition[] = [
  {
    id: 'vigilance',
    description: 'The machine or a run needs attention.',
    // Fast, because a machine condition that has gone away has genuinely gone away. This is the
    // one drive where a stale high level would be actively misleading.
    decayPerMinute: 0.25,
    satiation: 0.7,
    threshold: 0.35,
  },
  {
    id: 'curiosity',
    description: 'Something new has appeared that it has not looked at.',
    decayPerMinute: 0.12,
    satiation: 0.5,
    threshold: 0.45,
  },
  {
    id: 'diligence',
    description: 'Work it already knows about is unfinished.',
    // Slowest of the motivating drives: an unfinished job does not become finished by being
    // ignored, so this one is supposed to keep nagging.
    decayPerMinute: 0.05,
    satiation: 0.4,
    threshold: 0.4,
  },
  {
    id: 'company',
    description: 'Nobody has said anything for a while.',
    // Satiation is near-total, and the thing that satiates it is the person speaking rather than
    // anything the loop does. Loneliness is answered by contact, not by talking to itself.
    decayPerMinute: 0.08,
    satiation: 0.95,
    threshold: 0.6,
  },
  {
    id: 'rest',
    description: 'Recent spending, which suppresses everything else.',
    // The only drive whose decay is the point rather than a housekeeping detail: this number is
    // how quickly the loop becomes willing to work again, and at 0.3 an exhausted loop is back to
    // roughly a third of its tiredness within an hour.
    decayPerMinute: 0.3,
    satiation: 0,
    threshold: 1.1,
  },
];

const definition = (id: DriveId): DriveDefinition =>
  DRIVES.find((drive) => drive.id === id) ?? DRIVES[0];

export const emptyDrives = (now: number): DriveReading[] =>
  DRIVES.map((drive) => ({ id: drive.id, level: 0, updatedAt: now }));

export function normalizeDrives(value: unknown, now: number): DriveReading[] {
  const rows = Array.isArray(value) ? (value as Partial<DriveReading>[]) : [];
  return DRIVES.map((drive) => {
    const saved = rows.find((row) => row?.id === drive.id);
    const level = Number(saved?.level);
    const updatedAt = Number(saved?.updatedAt);
    return {
      id: drive.id,
      level: Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0,
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.min(updatedAt, now) : now,
    };
  });
}

/**
 * Brings every drive up to `now`.
 *
 * Decay is computed from each drive's own `updatedAt` rather than from a global last-tick time,
 * so a loop that was switched off for a day, or a machine that was asleep, resumes with levels
 * that reflect the elapsed time instead of one tick's worth of it.
 */
export function decay(readings: DriveReading[], now: number): DriveReading[] {
  return readings.map((reading) => {
    const minutes = Math.max(0, (now - reading.updatedAt) / 60_000);
    if (!minutes) return reading;
    const rate = definition(reading.id).decayPerMinute;
    return { ...reading, level: reading.level * Math.pow(1 - rate, minutes), updatedAt: now };
  });
}

/**
 * Raises drives from what is on the bus.
 *
 * Saturating rather than additive: an impulse of weight 0.6 pulls its drive six tenths of the way
 * from where it is to 1, so ten mild impulses cannot manufacture a crisis and one real one still
 * moves the number a long way. Additive feeding was the first thing tried here and it meant the
 * loudest signal on a busy machine was always just "many things are happening".
 */
export function feed(readings: DriveReading[], impulses: readonly Impulse[], now: number): DriveReading[] {
  const next = readings.map((reading) => ({ ...reading }));
  for (const impulse of impulses) {
    const target = next.find((reading) => reading.id === FEEDS[impulse.kind]);
    if (!target) continue;
    target.level = Math.min(1, target.level + (1 - target.level) * impulse.weight);
    target.updatedAt = now;
  }
  return next;
}

/** Adds to `rest`: what one unit of spending costs the loop's willingness to spend again. */
export const REST_COST = {
  deliberation: 0.25,
  act: 0.2,
  speech: 0.35,
} as const;

export function tire(readings: DriveReading[], amount: number, now: number): DriveReading[] {
  return readings.map((reading) =>
    reading.id === 'rest'
      ? { ...reading, level: Math.min(1, reading.level + amount), updatedAt: now }
      : reading
  );
}

/** A verdict satisfied these drives. Called with the drives the consumed impulses fed. */
export function satiate(readings: DriveReading[], ids: readonly DriveId[], now: number): DriveReading[] {
  return readings.map((reading) =>
    ids.includes(reading.id)
      ? { ...reading, level: Math.max(0, reading.level * (1 - definition(reading.id).satiation)), updatedAt: now }
      : reading
  );
}

export const levelOf = (readings: readonly DriveReading[], id: DriveId): number =>
  readings.find((reading) => reading.id === id)?.level ?? 0;

/**
 * The single number the gate compares against a threshold.
 *
 * The loudest motivating drive, less tiredness. Loudest rather than summed because drives measure
 * different things and adding them says nothing: "a bit curious about five things" is not a
 * reason to interrupt anyone, and summing makes it outrank one genuinely urgent reading.
 */
export function salience(readings: readonly DriveReading[]): { value: number; driver: DriveId | null } {
  const rest = levelOf(readings, 'rest');
  let driver: DriveId | null = null;
  let best = 0;
  for (const drive of DRIVES) {
    if (drive.id === 'rest') continue;
    const level = levelOf(readings, drive.id);
    // Each drive is scored against its own threshold, so one with a high bar — company, which
    // gates unprompted contact — does not win a tick merely by having a high number.
    const scored = level < drive.threshold ? 0 : level;
    if (scored > best) {
      best = scored;
      driver = drive.id;
    }
  }
  return { value: Math.max(0, best - rest), driver };
}

export interface GateInput {
  readings: readonly DriveReading[];
  impulses: readonly Impulse[];
  concerns: readonly ImpulseConcern[];
  now: number;
  lastDeliberationAt: number | null;
  budget: ImpulseBudget;
  spend: { deliberations: number };
}

export interface GateVerdict {
  deliberate: boolean;
  /** Plain language, journalled on every tick and shown in the panel. */
  reason: string;
  /** Which drive carried it, when one did. */
  driver: DriveId | null;
  salience: number;
}

/** Floor on salience. Below this, the tick is not interesting enough to pay a model for. */
export const SALIENCE_FLOOR = 0.3;
/**
 * No two deliberations closer together than this, whatever the budget says.
 *
 * The hourly budget alone permits twenty deliberations in the same minute, which is both the
 * worst thing the loop could do to a single-slot GPU and the exact shape of a runaway. Separate
 * from the budget because it is a different kind of limit: one is a ceiling on cost, this is a
 * floor on the loop's own period.
 */
export const MIN_DELIBERATION_GAP_MS = 90_000;

/**
 * The cheap predicate. No inference, no I/O, no allocation worth mentioning.
 *
 * The order of these checks is the order of their cost to get wrong. Budget first, because
 * exceeding it is the failure with a bill attached; then the period floor; then whether anything
 * is actually on the bus; then whether the drives make it interesting. The last check is the only
 * one that involves judgement, and it is still arithmetic.
 */
export function shouldDeliberate(input: GateInput): GateVerdict {
  const { value, driver } = salience(input.readings);
  const base = { driver, salience: Number(value.toFixed(3)) };

  if (input.budget.deliberationsPerHour <= 0) {
    return { ...base, deliberate: false, reason: 'Deliberation budget is zero.' };
  }
  if (input.spend.deliberations >= input.budget.deliberationsPerHour) {
    return {
      ...base,
      deliberate: false,
      reason: `Hourly budget spent (${input.spend.deliberations}/${input.budget.deliberationsPerHour}).`,
    };
  }
  if (input.lastDeliberationAt !== null && input.now - input.lastDeliberationAt < MIN_DELIBERATION_GAP_MS) {
    const seconds = Math.ceil((MIN_DELIBERATION_GAP_MS - (input.now - input.lastDeliberationAt)) / 1000);
    return { ...base, deliberate: false, reason: `Too soon after the last one; ${seconds}s to go.` };
  }
  if (!input.impulses.length) {
    // The one case that is genuinely nothing: no producer has anything to say. A tick that gets
    // here is why the feature is affordable at all, and on an idle machine it is almost all of them.
    return { ...base, deliberate: false, reason: 'Nothing on the bus.' };
  }
  if (!driver) {
    return {
      ...base,
      deliberate: false,
      reason: 'Impulses are below every drive threshold.',
    };
  }
  if (value < SALIENCE_FLOOR) {
    const rest = levelOf(input.readings, 'rest');
    return {
      ...base,
      deliberate: false,
      reason:
        rest > 0.5
          ? `Resting after recent work (rest ${rest.toFixed(2)}).`
          : `Not salient enough (${value.toFixed(2)} < ${SALIENCE_FLOOR}).`,
    };
  }

  // A novelty check, and the last line of defence against the collapse this whole design is
  // arranged around. If every impulse on the bus is already a concern the loop has looked at
  // several times, thinking about them again is not thinking.
  const fresh = input.impulses.some((impulse) => {
    const seen = input.concerns.find((concern) => concern.text === impulse.summary);
    return !seen || seen.visits < 3;
  });
  if (!fresh) {
    return { ...base, deliberate: false, reason: 'Everything on the bus is already a visited concern.' };
  }

  return { ...base, deliberate: true, reason: `${driver} at ${value.toFixed(2)}.` };
}

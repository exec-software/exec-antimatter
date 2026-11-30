import { randomUUID } from 'node:crypto';
import {
  IMPULSE_QUEUE_LIMIT,
  type Impulse,
  type ImpulseKind,
} from '../../api/impulse';

/**
 * The impulse bus.
 *
 * Everything that can get the loop's attention arrives here, and the loop is one consumer rather
 * than the owner. That factoring is the part worth defending: the heartbeat's own self-generated
 * interest is one producer among several, which means the feature people will actually ask for —
 * "start X when Y finishes" — is a producer and a subscriber rather than a second mechanism
 * bolted alongside this one. It also means the whole of this file is testable with no model, no
 * GPU and no clock, which is the only reason the gating rules below could be written honestly.
 *
 * Three rules, and all three exist because of the same failure. A loop that reconsiders the same
 * thing forever is the characteristic way this idea dies:
 *
 *  - **Identity.** Two impulses with the same `key` are one impulse arriving twice. The louder
 *    one survives and the newer one's timestamp wins, so a condition that persists stays on the
 *    bus as one item rather than sixty.
 *  - **Refractory.** Once a verdict has used an impulse up, that key is deaf for a while. Without
 *    it, a GPU that is still hot one minute later is indistinguishable from a GPU that has just
 *    got hot, and the loop will keep having the same thought while the condition lasts.
 *  - **Bounded.** The queue has a ceiling, and at the ceiling the *quietest* item is dropped
 *    rather than the newest. A bus that drops the newest under pressure goes deaf exactly when
 *    the machine has most to say.
 */

/**
 * How long one key stays deaf after a verdict consumed it.
 *
 * Per kind, because the natural period of these things differs by two orders of magnitude. A
 * failed task is worth reconsidering in a quarter of an hour; the fact that nobody has spoken
 * since this morning is not worth reconsidering every quarter of an hour, and a machine condition
 * sits in between. These are starting points from the shape of the signals, not measurements.
 */
export const REFRACTORY_MS: Record<ImpulseKind, number> = {
  clock: 30 * 60_000,
  vitals: 10 * 60_000,
  task: 15 * 60_000,
  workspace: 5 * 60_000,
  message: 2 * 60_000,
  /** Shortest, because something outside asked for this on purpose and knows it did. */
  external: 60_000,
  /**
   * Longest by a distance. A note the loop left for itself is the one producer that can feed on
   * its own output, so the cost of reconsidering it too eagerly is the collapse this design is
   * built to avoid — and unlike every other kind here, nothing in the world will contradict it.
   */
  self: 45 * 60_000,
};

/**
 * How many deliberations may be shown the same impulse before it is silenced anyway.
 *
 * The refractory period only engages on a key a verdict actually names, and a model under no
 * obligation to name anything routinely declines to: it decides to do nothing, says so, lists
 * nothing as consumed, and the impulse is still sitting on the bus ninety seconds later. The
 * first run of the loop's own tests did exactly this and produced seven deliberations about one
 * hot GPU in twenty minutes. So being *looked at* counts too — twice, and the bus takes the
 * decision the model would not: it has been considered, nothing came of it, let it rest.
 */
export const MAX_CONSIDERATIONS = 2;

/**
 * How many times a silence doubles for a condition that will not go away.
 *
 * A flat refractory period is not enough on its own, and the loop's own tests showed why: a GPU
 * that stays hot is re-published the moment its silence lapses, considered twice more, silenced
 * again, and so on — twelve deliberations an hour, for ever, about one unchanging fact. So each
 * silence on a key doubles the next one. The world repeating itself while the loop does nothing
 * about it is evidence that the loop's interest was misplaced, and interest that has been
 * misplaced five times running should be nearly gone: at the cap a ten-minute period has become
 * two and a half hours.
 *
 * A condition that genuinely clears resets this — see `forget` below — so a hot afternoon does
 * not make the loop permanently deaf to temperature.
 */
export const MAX_ESCALATION = 4;

const MAX_SUMMARY = 240;
const MAX_KEY = 120;
const MAX_DETAIL_KEYS = 12;

const keyPattern = /^[a-z][a-z0-9]*(\.[a-z0-9_-]+)+$/i;

/** Accepted from producers inside the app and, through `external`, from outside it. */
export interface ImpulseInput {
  kind: ImpulseKind;
  key: string;
  summary: string;
  weight?: number;
  at?: number;
  detail?: Record<string, string | number | boolean | null>;
}

const detailOf = (value: ImpulseInput['detail']): Impulse['detail'] => {
  if (!value || typeof value !== 'object') return undefined;
  const entries = Object.entries(value)
    .filter(([, item]) => item === null || ['string', 'number', 'boolean'].includes(typeof item))
    .slice(0, MAX_DETAIL_KEYS)
    .map(([name, item]) => [name.slice(0, 64), typeof item === 'string' ? item.slice(0, 500) : item] as const);
  return entries.length ? Object.fromEntries(entries) : undefined;
};

export function normalizeInput(input: ImpulseInput, now: number): Impulse {
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  if (!keyPattern.test(key) || key.length > MAX_KEY) {
    throw new Error('An impulse key must be a dotted identifier such as "vitals.gpu.hot".');
  }
  if (!REFRACTORY_MS[input.kind]) throw new Error(`Unknown impulse kind: ${String(input.kind)}`);
  const summary = typeof input.summary === 'string' ? input.summary.trim().slice(0, MAX_SUMMARY) : '';
  if (!summary) throw new Error('An impulse needs a one-line summary.');
  const weight = Number(input.weight);
  const at = Number(input.at);
  return {
    id: randomUUID(),
    kind: input.kind,
    key,
    summary,
    weight: Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0.5,
    at: Number.isFinite(at) && at > 0 ? at : now,
    ...(detailOf(input.detail) ? { detail: detailOf(input.detail) } : {}),
  };
}

export class ImpulseBus {
  private readonly queue = new Map<string, Impulse>();
  /**
   * key → its silence.
   *
   * `until` is when it may be heard again. `escalation` is how many times it has been silenced
   * without the condition clearing, which doubles the next period. `forget` is when the whole
   * entry lapses: one further refractory period of genuine quiet, after which a key that comes
   * back is treated as news again rather than as the same old thing.
   */
  private readonly deaf = new Map<string, { until: number; escalation: number; forget: number }>();
  /** key → how many deliberations have been shown it without settling it. */
  private readonly considered = new Map<string, number>();
  private dropped = 0;

  constructor(private readonly limit = IMPULSE_QUEUE_LIMIT) {}

  /**
   * Offers an impulse to the bus. Returns whether it landed.
   *
   * A refractory key is dropped silently and that is not a failure: silence is the whole purpose
   * of the mechanism, and a producer that treats "not now" as an error will try to route around
   * it. A malformed impulse, on the other hand, throws — that is a bug in the producer, and the
   * `external` door in particular should hear about it rather than post into a void.
   */
  publish(input: ImpulseInput, now = Date.now()): boolean {
    const impulse = normalizeInput(input, now);
    // A lapsed silence is kept rather than deleted: the escalation count is how the bus knows
    // this is the same condition coming back, which is the difference between a backoff and a
    // period that resets every time the producer says the same thing again.
    if ((this.deaf.get(impulse.key)?.until ?? 0) > now) return false;

    const existing = this.queue.get(impulse.key);
    if (existing) {
      // Same thing, said again. Keep the louder reading and the newer timestamp, so a condition
      // that is getting worse is allowed to get louder but cannot queue twice.
      this.queue.set(impulse.key, {
        ...existing,
        weight: Math.max(existing.weight, impulse.weight),
        summary: impulse.summary,
        at: Math.max(existing.at, impulse.at),
        ...(impulse.detail ? { detail: impulse.detail } : {}),
      });
      return true;
    }

    this.queue.set(impulse.key, impulse);
    if (this.queue.size > this.limit) {
      const quietest = [...this.queue.values()].sort((a, b) => a.weight - b.weight || a.at - b.at)[0];
      if (quietest) {
        this.queue.delete(quietest.key);
        this.dropped++;
      }
      // If the newcomer was itself the quietest it has just been dropped, which is correct: a
      // full bus should not be displaceable by something less important than everything on it.
      return this.queue.has(impulse.key);
    }
    return true;
  }

  /** Loudest first, then oldest. What a deliberation is shown, in the order it is shown. */
  pending(): Impulse[] {
    return [...this.queue.values()].sort((a, b) => b.weight - a.weight || a.at - b.at);
  }

  size(): number {
    return this.queue.size;
  }

  /** How many impulses the ceiling has cost since the loop started. Shown in the panel. */
  overflowed(): number {
    return this.dropped;
  }

  /**
   * A verdict used these keys up: take them off the bus and make them deaf.
   *
   * Unknown keys are accepted and still made deaf. A deliberation naming an impulse that has
   * since left the queue is reporting a real decision about a real condition, and the refractory
   * period is the part of that decision worth keeping.
   */
  consume(keys: readonly string[], now = Date.now()): void {
    for (const key of keys) this.silence(key, now);
    this.sweep(now);
  }

  private silence(key: string, now: number): void {
    const kind = this.queue.get(key)?.kind ?? 'external';
    const previous = this.deaf.get(key);
    const escalation = Math.min(MAX_ESCALATION, (previous && now < previous.forget ? previous.escalation : 0) + 1);
    const base = REFRACTORY_MS[kind];
    const period = base * Math.pow(2, escalation - 1);
    this.queue.delete(key);
    this.considered.delete(key);
    this.deaf.set(key, { until: now + period, escalation, forget: now + period + base });
  }

  /**
   * A deliberation was shown these impulses and did not settle them.
   *
   * Past `MAX_CONSIDERATIONS` the bus silences them on the model's behalf. Without this the only
   * thing standing between the loop and one thought forever is the model's willingness to admit
   * it has finished with something, which is not a thing to depend on: declining to name a key
   * costs the model nothing and keeps the impulse in front of it indefinitely.
   */
  consider(keys: readonly string[], now = Date.now()): void {
    for (const key of keys) {
      if (!this.queue.has(key)) continue;
      const count = (this.considered.get(key) ?? 0) + 1;
      if (count >= MAX_CONSIDERATIONS) this.silence(key, now);
      else this.considered.set(key, count);
    }
    this.sweep(now);
  }

  /** How many deliberations have seen a queued impulse without settling it. For the panel. */
  considerations(key: string): number {
    return this.considered.get(key) ?? 0;
  }

  /**
   * Drops everything currently queued without making anything deaf.
   *
   * For a loop being switched off, where the right behaviour on being switched back on is to
   * sense the world again from scratch rather than to wake up holding yesterday's reasons.
   */
  clear(): void {
    this.queue.clear();
    this.deaf.clear();
    this.considered.clear();
  }

  /** Expired refractory entries, so a loop left running for a week does not accumulate keys. */
  sweep(now = Date.now()): void {
    for (const [key, silence] of this.deaf) if (silence.forget <= now) this.deaf.delete(key);
  }

  /**
   * When this key may be heard again, or null if it may be heard now.
   *
   * Takes `now` rather than reading the clock, because a lapsed silence is deliberately kept on
   * file for one more period to carry its escalation count: "silenced" and "on record" are two
   * different states here, and only the first one is what a caller asking this wants to know.
   */
  silencedUntil(key: string, now = Date.now()): number | null {
    const until = this.deaf.get(key)?.until ?? 0;
    return until > now ? until : null;
  }

  /** How many times this key has been silenced without its condition clearing. */
  escalation(key: string): number {
    return this.deaf.get(key)?.escalation ?? 0;
  }
}

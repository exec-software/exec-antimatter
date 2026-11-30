/**
 * The impulse loop: what a model does when nobody has asked it anything.
 *
 * Every turn Antimatter runs today begins with a person. The renderer dispatches, or a paired
 * remote device does, or a schedule fires a task someone wrote earlier — and Bot chat says so
 * outright in its own instructions: a mention "arrives between steps or at the next human-started
 * turn; they never start a turn." That invariant is load-bearing and it is also the reason a model
 * here has no continuity. It exists in bursts, each one begun by someone else.
 *
 * This is the other thing. A heartbeat that runs while the window is closed, carrying a small
 * amount of state forward, and allowed — under budgets, behind a flag, and only with the switches
 * in `ImpulseSettings` turned on one at a time — to decide that something is worth doing or worth
 * saying before anyone asks.
 *
 * The temptation is to build this as a cron job that asks a model "anything you want to do?" every
 * thirty seconds. That fails in one of two ways, which are the same failure: it answers "nothing"
 * two thousand times, or it latches onto one preoccupation and loops on it forever. Human thought
 * does not collapse that way because the substrate will not let it — hunger, light, fatigue, a
 * noise outside. The inputs never stop moving, so the loop never settles.
 *
 * So the design rule here is that impulses come from measurements, never from the model's
 * imagination. `src/main/vitals` already samples real GPU temperature, memory pressure and load
 * from procfs once a second; the task queue already knows what failed; the clock already knows how
 * long the person has been gone. Those are the drives. A model asked to invent its own motivations
 * will confabulate them, and confabulated drives have no gradient to follow.
 *
 * The second rule is that most ticks must never reach a model. `BEHOLDD_PARALLEL=1` on this
 * machine means one slot: a loop that deliberates on every heartbeat does not run beside the
 * person's chat, it runs *in front of it*, and their window appears wedged for no visible reason.
 * The cheap predicate in `drives.ts` decides before any inference happens, and the common answer
 * is no.
 */

/**
 * Where an impulse came from.
 *
 * `self` is the only one that originates inside the model, and it is deliberately the weakest: it
 * exists so a deliberation can leave itself a note for later ("come back to this once the build
 * finishes") rather than so the loop can feed on its own output. A loop whose only producer is
 * `self` is the attractor collapse this design is built to avoid.
 */
export type ImpulseKind =
  /** The heartbeat itself, and time-of-day or silence crossing a threshold. */
  | 'clock'
  /** The machine's own state: temperature, memory pressure, a filling disk. */
  | 'vitals'
  /** Queue news — something finished, something failed, something has been pending too long. */
  | 'task'
  /** The workspace changed under it. */
  | 'workspace'
  /** A message arrived that nothing is waiting on. */
  | 'message'
  /** Something outside Antimatter posted it. This is the `kick off X when Y finishes` door. */
  | 'external'
  /** A note a previous deliberation left for itself. */
  | 'self';

/** The five drives, and why each one is a measurement rather than a mood. */
export type DriveId =
  /** The machine needs attention: heat, pressure, a failed run. Fed by `vitals` and `task`. */
  | 'vigilance'
  /** Something new appeared that it has not looked at. Fed by `workspace` and `message`. */
  | 'curiosity'
  /** Work it already knows about is unfinished. Fed by the queue and the working set. */
  | 'diligence'
  /** Time since the person last said anything. Fed by the clock, satiated by contact. */
  | 'company'
  /**
   * The brake, and the only drive that suppresses rather than motivates.
   *
   * It rises with everything the loop spends — deliberations, tool calls, words said — and falls
   * while it does nothing. With no such term a loop under budget still behaves like a loop with no
   * budget until the instant it runs out, and then stops dead; with it, activity makes further
   * activity less likely, which is the shape restraint actually has.
   */
  | 'rest';

export interface Impulse {
  id: string;
  kind: ImpulseKind;
  /**
   * Stable identity, dotted: `vitals.gpu.hot`, `task.failed.<id>`, `clock.silence`.
   *
   * Two impulses with the same key are the same impulse arriving twice, which is what makes
   * deduplication and refractory periods possible. A producer that mints a fresh key every tick —
   * by putting a timestamp in it, say — defeats both, and the loop will consider the same thing
   * forever without ever noticing it is repeating itself.
   */
  key: string;
  /** One line, in the language the model will read. Not a log line. */
  summary: string;
  /** 0..1, how loud this is before any drive weighting. */
  weight: number;
  at: number;
  /** Structured facts a deliberation may want. Scalars only: this is rendered into a prompt. */
  detail?: Record<string, string | number | boolean | null>;
}

export interface DriveReading {
  id: DriveId;
  /** 0..1. */
  level: number;
  updatedAt: number;
}

/**
 * What the loop may do with a tick, in ascending order of consequence.
 *
 * The order matters because every permission gate clamps downward: a verdict the settings do not
 * allow becomes the next lowest action it does allow, and the journal records both what was
 * decided and what was permitted. A loop that silently discarded disallowed verdicts would be
 * indistinguishable from a loop whose gate had stopped working.
 */
export type ImpulseAction =
  /** Nothing. The common answer, and the only one that costs nothing. */
  | 'sleep'
  /** Write it down and carry on. The default ceiling for a newly enabled loop. */
  | 'note'
  /** Hand work to an agent through the existing queue. */
  | 'act'
  /** Say something to the person unprompted. */
  | 'speak';

/** What a deliberation is shown. Assembled fresh each time, never accumulated. */
export interface ImpulseDeliberation {
  at: number;
  /** What is on the bus, loudest first. */
  impulses: Impulse[];
  drives: DriveReading[];
  /** The standing concerns, carried between ticks. */
  workingSet: ImpulseConcern[];
  /** The tail of the journal, so it can see that it has considered this before. */
  recent: ImpulseJournalEntry[];
  /** What it is allowed to do right now, after settings and budget. */
  permitted: ImpulseAction[];
}

/**
 * A standing concern: the part of the loop's state that is not a measurement.
 *
 * This is the continuity mechanism, and it is deliberately small and deliberately not a
 * transcript. A long-running conversation is the obvious implementation and the wrong one: the
 * prompt cache here dies on compaction and never re-warms while idle, and a model stops calling
 * tools reliably after a fold. Short turns over a stable, hand-built prefix keep the cache warm
 * and compaction out of the picture entirely — but then nothing survives the turn unless it is
 * written down on purpose, which is what this is.
 *
 * It is also the Pensieve seam. Today a concern is a row in a JSON file with a decaying weight.
 * The intent is that it becomes a write-back into a real memory store — see `ImpulseMemoryHook`.
 */
export interface ImpulseConcern {
  id: string;
  /** One line. What it is attending to. */
  text: string;
  /** 0..1, decays like a drive; a concern nothing refreshes eventually leaves the set. */
  weight: number;
  createdAt: number;
  updatedAt: number;
  /** How many ticks have looked at this. The novelty check reads it. */
  visits: number;
  /** Where this came from, so a concern can be traced back to the impulse that raised it. */
  origin: ImpulseKind;
}

export interface ImpulseDecision {
  action: ImpulseAction;
  /** Why, in one line. Journalled whatever the action, including `sleep`. */
  reason: string;
  /** For `act`: which agent, and the task it is given. */
  agentId?: string;
  title?: string;
  prompt?: string;
  /** For `speak`: what to say. */
  message?: string;
  /** Impulse keys this verdict used up. They satiate their drives and enter refractory. */
  consumed?: string[];
  /** Concerns to add or refresh in the working set. */
  concerns?: { text: string; weight?: number; origin?: ImpulseKind }[];
  /** Concern ids to drop, because they are finished or were a dead end. */
  resolved?: string[];
}

/**
 * Spend ceilings, per rolling hour.
 *
 * Deliberately per-hour rather than per-day: a daily budget spent in the first ten minutes leaves
 * the loop dead for twenty-three hours and fifty minutes, which reads as a bug to everyone
 * including the person who set it.
 */
export interface ImpulseBudget {
  /** How many ticks may reach a model. The GPU cost of the whole feature is this number. */
  deliberationsPerHour: number;
  /** How many agent tasks it may queue. */
  actsPerHour: number;
  /** How many times it may start a conversation. Small on purpose. */
  speechPerHour: number;
}

export interface ImpulseJournalEntry {
  id: string;
  at: number;
  /** What was on the bus when this tick ran. */
  impulses: { key: string; summary: string; weight: number }[];
  drives: DriveReading[];
  /**
   * Whether this tick reached a model.
   *
   * The interesting data in this whole feature is the set of entries where this is true and the
   * action is `sleep`: those are the ticks where something looked worth considering and the
   * considered answer was no. A loop that never produces them has a gate that is not thinking,
   * and a loop that produces only them has drives that are not connected to anything.
   */
  deliberated: boolean;
  action: ImpulseAction;
  /** What the deliberation asked for, when the gate clamped it to something smaller. */
  intended?: ImpulseAction;
  reason: string;
  /** The queued task, when the action was `act`. */
  taskId?: string;
  /** Tokens, where the provider reported them, so the hourly cost is answerable. */
  tokens?: number;
  /**
   * Where this entry was written back to, once a memory store exists to write it to.
   *
   * Null means "nowhere yet", which is every entry today. It is in the schema from the start
   * because retrofitting provenance onto a journal that has already run for months is how you
   * end up with a memory store whose rows cannot be traced to anything.
   */
  memory?: { store: string; ref: string } | null;
}

/** Live state, for the panel and for `impulse:state`. */
export interface ImpulseLoopState {
  enabled: boolean;
  running: boolean;
  lastTickAt: number | null;
  lastDeliberationAt: number | null;
  nextTickAt: number | null;
  drives: DriveReading[];
  pending: { key: string; summary: string; weight: number }[];
  workingSet: ImpulseConcern[];
  /** Spend in the current rolling hour, against `ImpulseBudget`. */
  spend: { deliberations: number; acts: number; speech: number };
  /** Why the last tick did not deliberate, when it did not. Plain language, for the panel. */
  lastGate: string | null;
  error: string | null;
}

export interface ImpulseSettings {
  enabled: boolean;
  /** Seconds between heartbeats. The floor is enforced in `normalizeImpulse`. */
  tickSeconds: number;
  /**
   * The model that answers a deliberation, as `sourceId` and model id.
   *
   * Null means whatever chat would use, which is the wrong answer on this hardware and is only
   * the default because it is the one that works on an install with one source. The right answer
   * is a small model — the gate is a yes/no over a short, stable context, which is what the NPU
   * box is for — escalating to the chat model only once something has decided to act.
   */
  gateProvider: string | null;
  gateModel: string | null;
  budget: ImpulseBudget;
  /** Whether it may queue agent work. Off even when the loop is on. */
  mayAct: boolean;
  /** Whether it may start a conversation. Off even when the loop is on. */
  maySpeak: boolean;
  /** The agent an `act` verdict is dispatched to. Verdicts naming anything else are refused. */
  actAgentId: string | null;
}

export const IMPULSE_TICK_FLOOR_SECONDS = 15;
export const IMPULSE_TICK_CEILING_SECONDS = 3600;
/** The bus is bounded; past this the quietest impulse is dropped rather than the newest. */
export const IMPULSE_QUEUE_LIMIT = 64;
/** Concerns kept in the working set. Past this the lightest is dropped. */
export const IMPULSE_CONCERN_LIMIT = 24;
/** Journal entries kept. Enough to see a week of a one-minute heartbeat's decisions, not its ticks. */
export const IMPULSE_JOURNAL_LIMIT = 500;
/** How much of the journal a deliberation is shown. */
export const IMPULSE_RECENT_WINDOW = 8;

export const DEFAULT_IMPULSE_BUDGET: ImpulseBudget = {
  deliberationsPerHour: 20,
  actsPerHour: 4,
  speechPerHour: 2,
};

/**
 * Off, and even when on it may only write in its own journal.
 *
 * Three switches rather than one, because "the loop runs" and "the loop may queue work on my
 * machine" and "the loop may interrupt me" are three different decisions and only the first is
 * cheap to undo. A person turning this on for the first time gets a heartbeat that thinks and
 * keeps a diary, which is enough to find out whether its judgement is worth anything before it is
 * given a way to act on it.
 */
export const DEFAULT_IMPULSE: ImpulseSettings = {
  enabled: false,
  tickSeconds: 60,
  gateProvider: null,
  gateModel: null,
  budget: DEFAULT_IMPULSE_BUDGET,
  mayAct: false,
  maySpeak: false,
  actAgentId: null,
};

const clampNumber = (value: unknown, low: number, high: number, fallback: number): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(high, Math.max(low, Math.trunc(parsed)));
};

const text = (value: unknown, max = 200): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
};

export function normalizeImpulseBudget(value: unknown): ImpulseBudget {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ImpulseBudget>;
  return {
    deliberationsPerHour: clampNumber(source.deliberationsPerHour, 0, 240, DEFAULT_IMPULSE_BUDGET.deliberationsPerHour),
    actsPerHour: clampNumber(source.actsPerHour, 0, 60, DEFAULT_IMPULSE_BUDGET.actsPerHour),
    speechPerHour: clampNumber(source.speechPerHour, 0, 60, DEFAULT_IMPULSE_BUDGET.speechPerHour),
  };
}

export function normalizeImpulse(value: unknown): ImpulseSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ImpulseSettings>;
  return {
    enabled: source.enabled === true,
    tickSeconds: clampNumber(source.tickSeconds, IMPULSE_TICK_FLOOR_SECONDS, IMPULSE_TICK_CEILING_SECONDS, DEFAULT_IMPULSE.tickSeconds),
    gateProvider: text(source.gateProvider, 120),
    gateModel: text(source.gateModel, 300),
    budget: normalizeImpulseBudget(source.budget),
    // Neither of these can be inherited from a stored file that predates them, and neither is
    // granted by `enabled`: an upgrade must never hand a running loop a capability it never had.
    mayAct: source.mayAct === true,
    maySpeak: source.maySpeak === true,
    actAgentId: text(source.actAgentId, 120),
  };
}

/** Ascending consequence, so a clamp is `min`. */
export const IMPULSE_ACTION_ORDER: ImpulseAction[] = ['sleep', 'note', 'act', 'speak'];

/**
 * What this loop may do, given the settings and what is left of the budget.
 *
 * `sleep` is always permitted and `note` is permitted whenever the loop is enabled at all: a loop
 * that cannot write down what it decided is a loop whose behaviour cannot be reviewed afterwards,
 * which is not a configuration anyone should be able to reach.
 */
export function permittedActions(
  settings: ImpulseSettings,
  spend: { acts: number; speech: number }
): ImpulseAction[] {
  const permitted: ImpulseAction[] = ['sleep', 'note'];
  if (settings.mayAct && spend.acts < settings.budget.actsPerHour) permitted.push('act');
  if (settings.maySpeak && spend.speech < settings.budget.speechPerHour) permitted.push('speak');
  return permitted;
}

/**
 * The hook a real memory store implements.
 *
 * Nothing implements it yet and the loop runs without one, which is the point: the write-back path
 * is specified before the store exists, so the store is built against a caller that already works
 * rather than the other way round. Pensieve's own write-back loop is open at the moment — capture
 * writes everything and consolidates none of it, and recall reads tables the writer never fills —
 * so the loop deliberately does not depend on it for continuity today. `ImpulseConcern` and the
 * journal are the local stand-in, and they are the shape a store has to be able to accept: a
 * durable thing with a weight that decays, a provenance trail back to the impulse that raised it,
 * and a visit count so the reader can tell a fact it keeps rediscovering from one it has learned.
 */
export interface ImpulseMemoryHook {
  /** Which store this is, for the journal's provenance field. */
  readonly store: string;
  /** Offer one journalled decision to the store. The returned ref lands in `entry.memory`. */
  write(entry: ImpulseJournalEntry, concerns: ImpulseConcern[]): Promise<string | null>;
  /**
   * Ask the store what it already knows that bears on these impulses.
   *
   * Returned concerns join the working set for this deliberation only; the store stays the owner.
   * This is the half that makes a swappable knowledge base worth having — the loop's attention is
   * shaped by what the store remembers, not only by what the last few ticks happened to see.
   */
  recall?(impulses: Impulse[], limit: number): Promise<ImpulseConcern[]>;
}

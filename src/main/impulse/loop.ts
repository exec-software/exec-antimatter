import {
  IMPULSE_RECENT_WINDOW,
  permittedActions,
  type DriveId,
  type ImpulseAction,
  type ImpulseConcern,
  type ImpulseDecision,
  type ImpulseDeliberation,
  type ImpulseJournalEntry,
  type ImpulseLoopState,
  type ImpulseMemoryHook,
  type ImpulseSettings,
} from '../../api/impulse';
import { ImpulseBus, type ImpulseInput } from './bus';
import { parseDecision as parse } from './deliberation';
import { FEEDS, REST_COST, decay, feed, satiate, shouldDeliberate, tire } from './drives';
import * as journal from './journal';

/**
 * The heartbeat.
 *
 * Everything this needs from the rest of Antimatter arrives as a function, which is not ceremony:
 * it is the only way the loop's behaviour over hours can be tested in milliseconds. A test drives
 * `tick()` with a fake clock, a fake set of producers and a `deliberate` that returns a decision
 * without a model, and asserts the thing that actually matters — that an idle machine costs no
 * inference, that a busy one does not spend its hour in four minutes, and that a verdict the
 * settings forbid is recorded as refused rather than quietly dropped.
 *
 * One tick, in order: weather the working set, decay the drives, ask the producers what has
 * changed, feed what they said onto the bus, then apply the cheap gate. Almost always the gate
 * says no and the tick ends there, having touched no model. When it says yes the loop assembles a
 * deliberation, clamps whatever comes back to what the settings permit, routes it, and writes down
 * what happened — including when what happened was that it decided to do nothing.
 */

export interface ImpulseActResult {
  taskId: string | null;
  /** Why it could not be dispatched, when it could not. Journalled as the entry's reason. */
  refused?: string;
}

export interface ImpulseLoopDeps {
  settings(): ImpulseSettings;
  now?(): number;
  /** A reason to skip this beat without spending inference or consuming inputs. */
  deferred?(): string | null;
  /**
   * The producers.
   *
   * Called every tick, and expected to be cheap: these are reads of state something else is
   * already sampling, not fresh measurements taken for the loop's benefit. A producer that throws
   * is logged and skipped rather than failing the tick — one broken sensor must not stop a
   * heartbeat, for the same reason a broken event listener does not stop a turn.
   */
  sense(now: number): Promise<ImpulseInput[]> | ImpulseInput[];
  /** The model call. Returns the raw reply and whatever the provider reported about cost. */
  deliberate(request: ImpulseDeliberation, signal: AbortSignal): Promise<{ reply: string; tokens?: number }>;
  /** Hands work to the agent queue. */
  act(decision: ImpulseDecision, settings: ImpulseSettings): Promise<ImpulseActResult>;
  /** Says something to the person. */
  speak(decision: ImpulseDecision): Promise<void>;
  /** A knowledge store, once one exists. Absent today; see `ImpulseMemoryHook`. */
  memory?(): ImpulseMemoryHook | null;
  onChange?(state: ImpulseLoopState): void;
  log?(message: string, error?: unknown): void;
}

export class ImpulseLoop {
  private readonly bus = new ImpulseBus();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private current: AbortController | null = null;
  private lastTickAt: number | null = null;
  private nextTickAt: number | null = null;
  private lastGate: string | null = null;
  private error: string | null = null;
  /**
   * Ticks that never reached a model, since the loop started.
   *
   * Counted here rather than journalled, and that is a deliberate asymmetry. At a sixty-second
   * heartbeat a quiet day is 1,440 ticks; writing each one down would push every real decision
   * out of a 500-entry journal within eight hours and turn the only record of the loop's
   * judgement into a log of its pulse. The journal holds decisions; this holds the pulse.
   */
  private quietTicks = 0;

  constructor(private readonly deps: ImpulseLoopDeps) {}

  private clock(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private note(message: string, error?: unknown): void {
    if (this.deps.log) this.deps.log(message, error);
    else if (error) console.error(`[impulse] ${message}`, error);
  }

  state(): ImpulseLoopState {
    const settings = this.deps.settings();
    const now = this.clock();
    return {
      enabled: settings.enabled,
      running: this.timer !== null,
      lastTickAt: this.lastTickAt,
      lastDeliberationAt: journal.lastDeliberationAt(),
      nextTickAt: this.nextTickAt,
      drives: journal.drives(),
      pending: this.bus.pending().map((impulse) => ({ key: impulse.key, summary: impulse.summary, weight: impulse.weight })),
      workingSet: journal.concerns(),
      spend: journal.spendSince(now),
      lastGate: this.lastGate,
      error: this.error,
    };
  }

  /** Quiet ticks and bus overflow, for the panel. Not persisted; it is this process's history. */
  counters(): { quietTicks: number; overflowed: number } {
    return { quietTicks: this.quietTicks, overflowed: this.bus.overflowed() };
  }

  private publishState(): void {
    try {
      this.deps.onChange?.(this.state());
    } catch (error) {
      this.note('state listener failed', error);
    }
  }

  /**
   * Starts the heartbeat. Idempotent, and a no-op while the feature is off.
   *
   * The first tick is deferred by one interval rather than run immediately: a loop that
   * deliberates during launch competes with the window for the same single inference slot, and
   * the person is right there waiting for a usable application.
   */
  start(): void {
    const settings = this.deps.settings();
    if (!settings.enabled || this.timer) return;
    this.error = null;
    this.schedule(settings.tickSeconds * 1000);
    this.publishState();
  }

  stop(): void {
    this.interrupt();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.nextTickAt = null;
    // The bus is cleared but the drives and the journal are not: being switched off should mean
    // waking up to sense the world again, not waking up holding yesterday's reasons — while the
    // record of what it decided, and how tired it was, is the part worth keeping.
    this.bus.clear();
    this.publishState();
  }

  /** Reacts to a settings change: on, off, or a new period. */
  reconcile(): void {
    const settings = this.deps.settings();
    if (!settings.enabled) {
      this.stop();
      return;
    }
    this.interrupt();
    if (!this.timer) {
      this.start();
      return;
    }
    this.schedule(settings.tickSeconds * 1000);
  }

  /** Foreground work and permission changes take priority over an unfinished beat. */
  interrupt(): void {
    this.current?.abort();
  }

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.nextTickAt = this.clock() + delay;
    const timer = setTimeout(() => {
      void this.tick().finally(() => {
        // Rescheduled from the end of the tick rather than on an interval, so a deliberation that
        // took forty seconds does not leave two ticks overlapping behind it.
        if (this.timer === timer) this.schedule(this.deps.settings().tickSeconds * 1000);
      });
    }, Math.max(1_000, delay));
    this.timer = timer;
    timer.unref?.();
  }

  /**
   * An outside producer offering an impulse.
   *
   * This is the door the API opens: `POST`-shaped work like "start the nightly summary when the
   * build finishes" is a caller publishing an `external` impulse and the loop deciding what to do
   * about it, rather than a second scheduling mechanism living alongside this one. Returns whether
   * it landed; a refractory key returning `false` is the mechanism working, not an error.
   */
  publish(input: ImpulseInput): boolean {
    const landed = this.bus.publish(input, this.clock());
    if (landed) this.publishState();
    return landed;
  }

  /** The person said something. Satiates `company` and keeps the loop from pestering them. */
  noteContact(at = this.clock()): void {
    if (!this.deps.settings().enabled) return;
    try { journal.noteContact(at); }
    catch (error) { this.note('could not record contact', error); }
  }

  /**
   * One beat. Never throws, and never leaves the loop unable to take the next one.
   *
   * Returns the journal entry when the tick produced one, and null when it ended at the gate.
   */
  async tick(): Promise<ImpulseJournalEntry | null> {
    if (this.current) return null;
    const settings = this.deps.settings();
    if (!settings.enabled) return null;
    const controller = new AbortController();
    this.current = controller;
    const signal = controller.signal;
    const now = this.clock();
    this.lastTickAt = now;

    try {
      if (this.deferBeat()) return null;
      journal.weatherConcerns(now);
      this.bus.sweep(now);

      let inputs: ImpulseInput[] = [];
      try {
        inputs = (await this.deps.sense(now)) ?? [];
      } catch (error) {
        this.note('producers failed', error);
      }
      if (signal.aborted || !this.deps.settings().enabled || this.deferBeat()) return null;
      for (const input of inputs) {
        try {
          this.bus.publish(input, now);
        } catch (error) {
          // A malformed impulse is a bug in one producer. Logged, and the rest still land.
          this.note(`rejected an impulse from ${String(input?.key)}`, error);
        }
      }

      const impulses = this.bus.pending();
      let drives = feed(decay(journal.drives(), now), impulses, now);
      const concerns = journal.concerns();
      const spend = journal.spendSince(now);

      const gate = shouldDeliberate({
        readings: drives,
        impulses,
        concerns,
        now,
        lastDeliberationAt: journal.lastDeliberationAt(),
        budget: settings.budget,
        spend,
      });
      this.lastGate = gate.reason;

      if (!gate.deliberate) {
        journal.saveDrives(drives);
        this.quietTicks++;
        this.publishState();
        return null;
      }

      const permitted = permittedActions(settings, spend);
      const entry = await this.deliberate({ settings, now, impulses, drives, concerns, permitted }, signal);
      drives = journal.drives();
      this.publishState();
      return entry;
    } catch (error) {
      if (signal.aborted) return null;
      // The outermost net. A tick that collapses must still cost the loop something, or a
      // reliably failing deliberation becomes a hot loop against whatever was failing.
      this.error = error instanceof Error ? error.message : 'The impulse loop failed.';
      this.note('tick collapsed', error);
      journal.saveDrives(tire(journal.drives(), REST_COST.deliberation, now));
      this.publishState();
      return null;
    } finally {
      this.current = null;
    }
  }

  private deferBeat(): boolean {
    const reason = this.deps.deferred?.();
    if (!reason) return false;
    this.lastGate = reason;
    this.publishState();
    return true;
  }

  private async deliberate(context: {
    settings: ImpulseSettings;
    now: number;
    impulses: ReturnType<ImpulseBus['pending']>;
    drives: ReturnType<typeof journal.drives>;
    concerns: ImpulseConcern[];
    permitted: ImpulseAction[];
  }, signal: AbortSignal): Promise<ImpulseJournalEntry | null> {
    const { settings, now, impulses, permitted } = context;
    let workingSet = context.concerns;

    // A store's recall joins this one deliberation and is never written back into the local
    // working set: the store stays the owner of what it remembers. Nothing implements this yet.
    const memory = this.deps.memory?.() ?? null;
    if (memory?.recall) {
      try {
        const recalled = await memory.recall(impulses, 8);
        workingSet = [...workingSet, ...recalled];
      } catch (error) {
        this.note(`memory recall from ${memory.store} failed`, error);
      }
    }
    if (signal.aborted || !this.deps.settings().enabled || this.deferBeat()) return null;

    const request: ImpulseDeliberation = {
      at: now,
      impulses,
      drives: context.drives,
      workingSet,
      recent: journal.journal(IMPULSE_RECENT_WINDOW),
      permitted,
    };

    // Tiredness is charged for the attempt, not for the outcome. The slot was occupied either way.
    journal.saveDrives(tire(context.drives, REST_COST.deliberation, now));

    let decision: ImpulseDecision;
    let intended: ImpulseAction;
    let tokens: number | undefined;
    try {
      const { reply, tokens: spent } = await this.deps.deliberate(request, signal);
      if (signal.aborted || !this.deps.settings().enabled || this.deferBeat()) return null;
      tokens = spent;
      const parsed = parse(reply, permitted);
      decision = parsed.decision;
      intended = parsed.intended;
      this.error = null;
    } catch (error) {
      if (signal.aborted || !this.deps.settings().enabled) return null;
      const message = error instanceof Error ? error.message : 'The gate model failed.';
      this.error = message;
      this.note('deliberation failed', error);
      // Journalled as a real entry, unlike a quiet tick: a deliberation that was paid for and
      // produced nothing is exactly what someone reviewing this feature needs to be able to see.
      return this.commit({
        now,
        impulses,
        deliberated: true,
        action: 'sleep',
        reason: `Deliberation failed: ${message}`,
        consumed: [],
        tokens,
      });
    }

    let action = decision.action;
    let reason = decision.reason;
    let taskId: string | undefined;

    // A verdict missing the thing that makes it actionable is a verdict the model did not
    // finish. Downgraded rather than refused, so the thought is still recorded.
    if (action === 'act' && !decision.prompt) {
      action = 'note';
      reason = `${reason} (no task given; kept as a note)`;
    }
    if (action === 'speak' && !decision.message) {
      action = 'note';
      reason = `${reason} (nothing to say; kept as a note)`;
    }

    if (action === 'act') {
      try {
        const result = await this.deps.act(decision, settings);
        if (result.taskId) taskId = result.taskId;
        else {
          action = 'note';
          reason = `${reason} (not dispatched: ${result.refused ?? 'the queue refused it'})`;
        }
      } catch (error) {
        action = 'note';
        reason = `${reason} (dispatch failed: ${error instanceof Error ? error.message : 'unknown error'})`;
        this.note('dispatch failed', error);
      }
    }

    if (action === 'speak') {
      try {
        await this.deps.speak(decision);
      } catch (error) {
        action = 'note';
        reason = `${reason} (could not be delivered: ${error instanceof Error ? error.message : 'unknown error'})`;
        this.note('speaking failed', error);
      }
    }
    if (signal.aborted || !this.deps.settings().enabled) return null;

    if (decision.concerns?.length) journal.rememberConcerns(decision.concerns, now);
    if (decision.resolved?.length) journal.resolveConcerns(decision.resolved, now);

    return this.commit({
      now,
      impulses,
      deliberated: true,
      action,
      ...(intended !== action ? { intended } : {}),
      reason,
      consumed: decision.consumed ?? [],
      ...(taskId ? { taskId } : {}),
      tokens,
    });
  }

  /**
   * Settles a tick: the bus, the drives and the journal, in that order.
   *
   * Consuming before satiating matters. The impulses tell us which drives were answered, so a
   * verdict that dealt with a hot GPU calms `vigilance` and a verdict that said something to the
   * person calms `company` — and nothing else is calmed, so a loop that acts on one thing does
   * not thereby decide it has dealt with everything.
   */
  private commit(input: {
    now: number;
    impulses: ReturnType<ImpulseBus['pending']>;
    deliberated: boolean;
    action: ImpulseAction;
    intended?: ImpulseAction;
    reason: string;
    consumed: string[];
    taskId?: string;
    tokens?: number;
  }): ImpulseJournalEntry {
    const consumed = input.consumed.filter((key) => key);
    const answered = new Set<DriveId>();
    for (const key of consumed) {
      const impulse = input.impulses.find((candidate) => candidate.key === key);
      if (impulse) answered.add(FEEDS[impulse.kind]);
    }
    if (input.action === 'speak') answered.add('company');

    this.bus.consume(consumed, input.now);
    // Everything it was shown and did not settle has still been considered, and a key considered
    // twice is silenced whatever the model said about it. See `MAX_CONSIDERATIONS`.
    this.bus.consider(
      input.impulses.map((impulse) => impulse.key).filter((key) => !consumed.includes(key)),
      input.now
    );

    let drives = journal.drives();
    if (answered.size) drives = satiate(drives, [...answered], input.now);
    if (input.action === 'act') drives = tire(drives, REST_COST.act, input.now);
    if (input.action === 'speak') drives = tire(drives, REST_COST.speech, input.now);
    journal.saveDrives(drives);

    const entry = journal.record({
      at: input.now,
      impulses: input.impulses.map((impulse) => ({ key: impulse.key, summary: impulse.summary, weight: impulse.weight })),
      drives,
      deliberated: input.deliberated,
      action: input.action,
      ...(input.intended ? { intended: input.intended } : {}),
      reason: input.reason,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.tokens !== undefined ? { tokens: input.tokens } : {}),
      memory: null,
    });

    const memory = this.deps.memory?.() ?? null;
    if (memory) {
      void memory
        .write(entry, journal.concerns())
        .then((ref) => {
          if (ref) journal.attachMemory(entry.id, { store: memory.store, ref });
        })
        .catch((error) => this.note(`memory write to ${memory.store} failed`, error));
    }

    return entry;
  }
}

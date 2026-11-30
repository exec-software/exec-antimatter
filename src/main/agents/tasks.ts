import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from '../privateState';
import * as schedule from './schedule';
import type { ScheduleSpec } from './schedule';
import type { AgentActivity, NotifyPolicy, Task, TaskParent, TaskReply, TaskRun, TaskSource, TaskState } from './types';

/**
 * The task queue.
 *
 * One shape for every kind of work, whatever asked for it: something you dispatched by hand,
 * something the router decided belonged elsewhere, something on a schedule. They differ by
 * `source` and nothing else, which is what lets one list answer "what are my agents doing" — a
 * question that becomes unanswerable the moment scheduled work lives somewhere separate.
 */

/** The current on-disk shape. Version 1 rows are migrated on read; see `normalise`. */
const VERSION = 2;

interface StoreFile {
  version: number;
  tasks: Task[];
}

/** Finished tasks are history, not state. Enough to see the day, not enough to become a log. */
const KEEP_FINISHED = 200;

/**
 * Runs kept per task.
 *
 * Per task, not globally, and this is the whole reason the number can be generous. A thirty-minute
 * monitor is forty-eight runs a day: held in the global finished-task list it would evict every
 * other task's record inside a week, which is why history could not simply be added to what was
 * already there. Fifty runs is a day of a half-hourly monitor, or a month of a nightly one.
 */
const KEEP_RUNS = 50;

let configPath = join(homedir(), '.antimatter', 'tasks.json');
let cache: StoreFile | null = null;
let listener: (() => void) | null = null;

export const useConfigPath = (path: string): void => {
  configPath = path;
  cache = null;
};

export const onChange = (callback: () => void): void => {
  listener = callback;
};

const read = (): StoreFile => {
  if (cache) return cache;
  const ownsDirectory = migratePrivateDirectory(dirname(configPath));
  if (!existsSync(configPath)) {
    cache = { version: VERSION, tasks: [] };
    return cache;
  }
  if (ownsDirectory) migratePrivateFile(configPath);
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as StoreFile;
    cache =
      (parsed?.version === 1 || parsed?.version === 2) && Array.isArray(parsed.tasks)
        ? { version: VERSION, tasks: parsed.tasks.map(normalise) }
        : { version: VERSION, tasks: [] };
  } catch (error) {
    console.error('[tasks] unreadable store, starting empty:', error);
    cache = { version: VERSION, tasks: [] };
  }
  return cache;
};

/**
 * One row, whichever build wrote it.
 *
 * Fields arrive over time and the rest of the code should never have to ask which version it is
 * reading. A version 1 row has a `schedule` string and no `spec`, so the spec is recovered from
 * the string; a row whose string cannot be parsed keeps running as a plain queued task rather
 * than being dropped, because losing somebody's monitor is worse than losing its schedule.
 */
const normalise = (task: Task): Task => {
  const spec = task.spec ?? schedule.fromLegacy(task.schedule ?? null);
  return {
    ...task,
    reply: task.reply ?? null,
    parent: task.parent ?? null,
    paused: task.paused === true,
    spec,
    schedule: spec ? schedule.describe(spec) : null,
    runs: Array.isArray(task.runs) ? task.runs.slice(0, KEEP_RUNS) : [],
    notify: task.notify ?? 'notable',
    notifyTo: task.notifyTo ?? null,
  };
};

function write(next: StoreFile): void {
  // Trim finished work rather than the queue: a pending task is never dropped to save space.
  const finished = next.tasks.filter((task) => task.state === 'done' || task.state === 'failed' || task.state === 'cancelled');
  const live = next.tasks.filter((task) => task.state === 'queued' || task.state === 'running');
  const kept = finished.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0)).slice(0, KEEP_FINISHED);

  cache = { version: VERSION, tasks: [...live, ...kept] };
  writePrivateFileAtomic(configPath, `${JSON.stringify(cache, null, 2)}\n`);
  listener?.();
}

export const list = (): Task[] =>
  [...read().tasks].sort((a, b) => {
    // Live work first, then by when it was asked for.
    const rank = (task: Task) => (task.state === 'running' ? 0 : task.state === 'queued' ? 1 : 2);
    return rank(a) - rank(b) || b.createdAt - a.createdAt;
  });

export const find = (id: string): Task | null => read().tasks.find((task) => task.id === id) ?? null;

export interface NewTask {
  agentId: string;
  title: string;
  prompt: string;
  source?: TaskSource;
  workspace?: string | null;
  /** Minutes between runs, for repeating work. Null or absent for one-shot. */
  everyMinutes?: number | null;
  /**
   * The schedule, when the caller has one. Takes precedence over `everyMinutes`, which remains
   * for the callers that only ever meant "every N minutes".
   */
  spec?: ScheduleSpec | null;
  /** Free text to read as a schedule: what a model writes, or what somebody typed. */
  scheduleText?: string | null;
  notify?: NotifyPolicy;
  /** The thread a notable run should post into. */
  notifyTo?: TaskReply | null;
  /** Set by the router, so the conversation that gave up the turn gets the answer back. */
  reply?: TaskReply | null;
  /** Set when a chat turn hands work to an agent itself and waits for it. */
  parent?: TaskParent | null;
  /**
   * Create it already running, for a caller that runs it immediately rather than queueing it.
   * Written as running in the same step, so the queue's worker can never claim it in between.
   */
  startNow?: boolean;
}

/** The schedule a caller asked for, by whichever of the three routes it used. */
const specFrom = (input: NewTask): ScheduleSpec | null => {
  if (input.spec) {
    schedule.validate(input.spec);
    return input.spec;
  }
  if (input.scheduleText && input.scheduleText.trim()) return schedule.parse(input.scheduleText);
  if (input.everyMinutes === null || input.everyMinutes === undefined) return null;
  const spec: ScheduleSpec = { kind: 'interval', minutes: input.everyMinutes, anchor: 'completion' };
  schedule.validate(spec);
  return spec;
};

export function add(input: NewTask): Task {
  const now = Date.now();
  const spec = specFrom(input);

  const task: Task = {
    id: randomUUID(),
    agentId: input.agentId,
    title: input.title.trim() || 'Untitled task',
    prompt: input.prompt,
    source: input.source ?? 'manual',
    reply: input.reply ?? null,
    parent: input.parent ?? null,
    state: input.startNow ? 'running' : 'queued',
    workspace: input.workspace ?? null,
    createdAt: now,
    startedAt: input.startNow ? now : null,
    finishedAt: null,
    carbonId: null,
    schedule: spec ? schedule.describe(spec) : null,
    spec,
    paused: false,
    dueAt: spec ? schedule.nextDue(spec, { now, finishedAt: null, createdAt: now }) : null,
    error: null,
    summary: null,
    runs: [],
    notify: input.notify ?? 'notable',
    notifyTo: input.notifyTo ?? null,
  };

  const current = read();
  write({ ...current, tasks: [task, ...current.tasks] });
  return task;
}

export function update(id: string, patch: Partial<Task>): Task | null {
  const current = read();
  const existing = current.tasks.find((task) => task.id === id);
  if (!existing) return null;

  const next = { ...existing, ...patch, id: existing.id };
  write({ ...current, tasks: current.tasks.map((task) => (task.id === id ? next : task)) });
  return next;
}

export function remove(id: string): void {
  const current = read();
  write({ ...current, tasks: current.tasks.filter((task) => task.id !== id) });
}

/** The next task that should run, or null when the queue is idle or everything is waiting. */
export function claim(): Task | null {
  const now = Date.now();
  const ready = read()
    .tasks.filter((task) => task.state === 'queued' && !task.paused && (task.dueAt === null || task.dueAt <= now))
    .sort((a, b) => (a.dueAt ?? a.createdAt) - (b.dueAt ?? b.createdAt) || a.createdAt - b.createdAt)[0];
  if (!ready) return null;
  return update(ready.id, { state: 'running', startedAt: now, error: null });
}

export interface Outcome {
  ok: boolean;
  summary?: string;
  error?: string;
  carbonId?: string;
  /** The run judged this result worth interrupting for. */
  notable?: boolean;
  /** What the run wanted to say, when it said anything. */
  note?: string | null;
}

/**
 * Records how a run ended. A repeating task goes back to the queue with its next due time
 * rather than staying finished, which is the whole difference between a schedule and a list.
 *
 * Every run is also appended to the task's own history before the task's live fields are
 * overwritten, so the sequence survives the row that only holds the latest.
 */
export function settle(id: string, outcome: Outcome): void {
  const task = find(id);
  if (!task) return;
  // Cancellation and shutdown/recovery are authoritative terminal transitions. A late provider
  // rejection from the run they interrupted must not overwrite them.
  if (task.state !== 'running') return;

  const finishedAt = Date.now();
  const run: TaskRun = {
    startedAt: task.startedAt ?? finishedAt,
    finishedAt,
    ok: outcome.ok,
    summary: outcome.summary ?? null,
    error: outcome.error ?? null,
    carbonId: outcome.carbonId ?? task.carbonId,
    notable: outcome.notable === true,
    note: outcome.note ?? null,
  };
  const runs = [run, ...task.runs].slice(0, KEEP_RUNS);

  const next = task.spec
    ? schedule.nextDue(task.spec, { now: finishedAt, finishedAt, createdAt: task.createdAt })
    : null;

  if (next !== null) {
    update(id, {
      state: 'queued',
      finishedAt,
      dueAt: next,
      summary: outcome.summary ?? null,
      error: outcome.error ?? null,
      carbonId: outcome.carbonId ?? task.carbonId,
      runs,
    });
    return;
  }

  update(id, {
    state: outcome.ok ? 'done' : 'failed',
    finishedAt,
    // A one-off schedule that has now run has nothing left to come due.
    dueAt: null,
    summary: outcome.summary ?? null,
    error: outcome.error ?? null,
    carbonId: outcome.carbonId ?? task.carbonId,
    runs,
  });
}

/** The last run, for the carry-forward a repeating task needs to avoid repeating itself. */
export const lastRun = (id: string): TaskRun | null => find(id)?.runs[0] ?? null;

export function cancel(id: string): void {
  const task = find(id);
  if (!task || task.state === 'done' || task.state === 'failed') return;
  update(id, { state: 'cancelled', finishedAt: Date.now(), schedule: null, spec: null, dueAt: null });
}

/**
 * Pausing affects future runs, leaving a run already in progress to finish safely.
 *
 * Resuming asks the schedule when the task is next due instead of adding an interval to now.
 * Adding to now meant a monitor you paused for an hour waited another full interval before
 * telling you anything, and a cron task resumed at 09:05 was pushed to the following day.
 */
export function setSchedulePaused(id: string, paused: boolean): Task {
  const task = find(id);
  if (!task?.spec) throw new Error('This task does not have a recurring schedule.');
  const spec = task.spec;
  return update(id, {
    paused,
    ...(!paused && task.state === 'queued'
      ? { dueAt: schedule.nextDue(spec, { now: Date.now(), finishedAt: task.finishedAt, createdAt: task.createdAt }) }
      : {}),
  })!;
}

/** Changes a live schedule: its timing, whether it speaks, or its brief. */
export function reschedule(
  id: string,
  change: { spec?: ScheduleSpec | null; scheduleText?: string | null; notify?: NotifyPolicy; prompt?: string; title?: string }
): Task {
  const task = find(id);
  if (!task) throw new Error('No such task.');

  const patch: Partial<Task> = {};
  if (change.prompt !== undefined) patch.prompt = change.prompt;
  if (change.title !== undefined) patch.title = change.title.trim() || task.title;
  if (change.notify !== undefined) patch.notify = change.notify;

  const wantsSchedule = change.spec !== undefined || change.scheduleText !== undefined;
  if (wantsSchedule) {
    const spec = change.spec ?? (change.scheduleText ? schedule.parse(change.scheduleText) : null);
    if (spec) schedule.validate(spec);
    patch.spec = spec;
    patch.schedule = spec ? schedule.describe(spec) : null;
    patch.dueAt = spec
      ? schedule.nextDue(spec, { now: Date.now(), finishedAt: task.finishedAt, createdAt: task.createdAt })
      : null;
  }

  return update(id, patch)!;
}

/**
 * Put work interrupted by an app exit back at the front of the queue.
 *
 * Except a chat turn's subagent: the turn that was waiting for it ended with the app, so running
 * it again would do the work for nobody. It is recorded as interrupted instead.
 */
export function requeueRunning(reason = 'Interrupted when Antimatter stopped; queued to resume.'): number {
  const current = read();
  let count = 0;
  const now = Date.now();
  const next = current.tasks.map((task) => {
    if (task.state !== 'running') return task;
    count += 1;
    if (task.source === 'chat') {
      return { ...task, state: 'failed' as const, finishedAt: now, error: 'Interrupted when Antimatter stopped.' };
    }
    return { ...task, state: 'queued' as const, startedAt: null, dueAt: now, error: reason };
  });
  if (count) write({ ...current, tasks: next });
  return count;
}

/** The schedules, for a caller that wants only the repeating work. */
export const schedules = (): Task[] => list().filter((task) => task.spec !== null);

export const counts = (): Record<TaskState, number> => {
  const totals: Record<TaskState, number> = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
  for (const task of read().tasks) totals[task.state] += 1;
  return totals;
};

export const activity = (names: Map<string, string>): AgentActivity[] =>
  list()
    .filter((task) => task.state === 'running' || (task.state === 'queued' && !task.paused))
    .map((task) => ({
      taskId: task.id,
      agentId: task.agentId,
      agentName: names.get(task.agentId) ?? task.agentId,
      title: task.title,
      state: task.state,
      startedAt: task.startedAt,
      carbonId: task.carbonId,
    }));

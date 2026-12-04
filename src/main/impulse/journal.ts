import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  IMPULSE_CONCERN_LIMIT,
  IMPULSE_JOURNAL_LIMIT,
  type DriveReading,
  type ImpulseConcern,
  type ImpulseJournalEntry,
  type ImpulseKind,
} from '../../api/impulse';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from '../privateState';
import { DRIVES, normalizeDrives, satiate } from './drives';

/**
 * What the loop carries between ticks, and what it did.
 *
 * Three things live here and they are three different kinds of thing, which is why they share one
 * file rather than one table: the drives are a measurement that must survive a restart or the
 * loop wakes up with no history; the working set is the continuity mechanism; the journal is the
 * record, and the record is the deliverable. Whether this feature works at all is a question
 * about the journal — specifically about the entries where a model was consulted and the answer
 * was `sleep`, which are the only evidence that the gate has judgement rather than a coin.
 *
 * The working set deserves its own note, because the obvious implementation is a conversation and
 * that is the wrong one. Everything measured on this machine says so: the prompt cache dies on
 * compaction and never re-warms while idle, and a model stops calling tools reliably after a
 * fold. A loop whose state is a growing transcript therefore degrades exactly as it accumulates
 * the history that was supposed to make it useful. Short turns over a stable prefix avoid all of
 * that, at the price that nothing survives a turn unless it is written down deliberately. These
 * rows are that deliberate writing-down.
 *
 * They are also the shape a real memory store has to accept — see `ImpulseMemoryHook`. A concern
 * is a durable claim with a decaying weight, a provenance trail back to the impulse kind that
 * raised it, and a visit count, so a reader can tell something the loop has learned from
 * something it keeps rediscovering. When Pensieve can accept a write, these rows are what it is
 * handed and `entry.memory` is where it answers.
 */

interface StoreFile {
  version: 1;
  drives: DriveReading[];
  concerns: ImpulseConcern[];
  journal: ImpulseJournalEntry[];
  /** When the person last said anything, which is the only thing that satiates `company`. */
  lastContactAt: number | null;
}

let configPath = join(homedir(), '.antimatter', 'impulse.json');
let cache: StoreFile | null = null;
let listener: (() => void) | null = null;

export const useConfigPath = (path: string): void => {
  configPath = path;
  cache = null;
};

export const onChange = (callback: () => void): void => {
  listener = callback;
};

const empty = (now: number): StoreFile => ({
  version: 1,
  drives: DRIVES.map((drive) => ({ id: drive.id, level: 0, updatedAt: now })),
  concerns: [],
  journal: [],
  lastContactAt: null,
});

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, max) : '';

const kindOf = (value: unknown): ImpulseKind => {
  const kinds: ImpulseKind[] = ['clock', 'vitals', 'task', 'workspace', 'message', 'external', 'self'];
  return kinds.includes(value as ImpulseKind) ? (value as ImpulseKind) : 'self';
};

function normalizeConcern(value: unknown, now: number): ImpulseConcern | null {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ImpulseConcern>;
  const body = text(source.text, 300);
  if (!body) return null;
  const weight = Number(source.weight);
  const createdAt = Number(source.createdAt);
  const updatedAt = Number(source.updatedAt);
  const visits = Number(source.visits);
  return {
    id: typeof source.id === 'string' && source.id.length <= 64 ? source.id : randomUUID(),
    text: body,
    weight: Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0.5,
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : now,
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : now,
    visits: Number.isFinite(visits) && visits > 0 ? Math.min(9999, Math.trunc(visits)) : 0,
    origin: kindOf(source.origin),
  };
}

function normalizeEntry(value: unknown): ImpulseJournalEntry | null {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<ImpulseJournalEntry>;
  const at = Number(source.at);
  if (!Number.isFinite(at) || at <= 0) return null;
  const actions = ['sleep', 'note', 'act', 'speak'];
  if (!actions.includes(String(source.action))) return null;
  return {
    id: typeof source.id === 'string' && source.id.length <= 64 ? source.id : randomUUID(),
    at,
    impulses: Array.isArray(source.impulses)
      ? source.impulses.slice(0, 16).map((row) => ({
          key: text(row?.key, 120),
          summary: text(row?.summary, 240),
          weight: Math.min(1, Math.max(0, Number(row?.weight) || 0)),
        }))
      : [],
    drives: normalizeDrives(source.drives, at),
    deliberated: source.deliberated === true,
    action: source.action as ImpulseJournalEntry['action'],
    ...(actions.includes(String(source.intended)) ? { intended: source.intended } : {}),
    reason: text(source.reason, 500),
    ...(typeof source.taskId === 'string' ? { taskId: source.taskId.slice(0, 64) } : {}),
    ...(Number.isFinite(Number(source.tokens)) ? { tokens: Math.max(0, Math.trunc(Number(source.tokens))) } : {}),
    memory:
      source.memory && typeof source.memory === 'object'
        ? { store: text(source.memory.store, 64), ref: text(source.memory.ref, 200) }
        : null,
  };
}

function read(): StoreFile {
  if (cache) return cache;
  const now = Date.now();
  const ownsDirectory = migratePrivateDirectory(dirname(configPath));
  if (!existsSync(configPath)) return (cache = empty(now));
  if (ownsDirectory) migratePrivateFile(configPath);
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<StoreFile> | null;
    if (parsed?.version !== 1) return (cache = empty(now));
    const lastContactAt = Number(parsed.lastContactAt);
    cache = {
      version: 1,
      drives: normalizeDrives(parsed.drives, now),
      concerns: (Array.isArray(parsed.concerns) ? parsed.concerns : [])
        .map((row) => normalizeConcern(row, now))
        .filter((row): row is ImpulseConcern => row !== null)
        .slice(0, IMPULSE_CONCERN_LIMIT),
      journal: (Array.isArray(parsed.journal) ? parsed.journal : [])
        .map((row) => normalizeEntry(row))
        .filter((row): row is ImpulseJournalEntry => row !== null)
        .slice(0, IMPULSE_JOURNAL_LIMIT),
      lastContactAt: Number.isFinite(lastContactAt) && lastContactAt > 0 ? lastContactAt : null,
    };
  } catch (error) {
    // An unreadable store is a loop that starts from rest with no memory of yesterday, which is
    // the harmless reading. Refusing to run instead would make a corrupt file into a dead
    // feature, and there is nothing here worth failing a launch over.
    console.error('[impulse] unreadable store, starting from rest:', error);
    cache = empty(now);
  }
  return cache;
}

function write(next: StoreFile): void {
  cache = {
    ...next,
    concerns: [...next.concerns].sort((a, b) => b.weight - a.weight || b.updatedAt - a.updatedAt).slice(0, IMPULSE_CONCERN_LIMIT),
    journal: [...next.journal].sort((a, b) => b.at - a.at).slice(0, IMPULSE_JOURNAL_LIMIT),
  };
  writePrivateFileAtomic(configPath, `${JSON.stringify(cache, null, 2)}\n`);
  listener?.();
}

export const drives = (): DriveReading[] => read().drives.map((reading) => ({ ...reading }));

export function saveDrives(readings: DriveReading[]): void {
  write({ ...read(), drives: readings.map((reading) => ({ ...reading })) });
}

export const concerns = (): ImpulseConcern[] => read().concerns.map((concern) => ({ ...concern }));

export const journal = (limit = IMPULSE_JOURNAL_LIMIT): ImpulseJournalEntry[] =>
  read().journal.slice(0, Math.max(0, limit)).map((entry) => ({ ...entry }));

export const lastContactAt = (): number | null => read().lastContactAt;

/**
 * The person said something.
 *
 * Recorded here rather than inferred from the conversation store because the loop needs it on
 * every tick and must not read a growing store to get it — and because "a person spoke" is one
 * fact whatever the surface was: a chat turn, a remote device, a voice session.
 */
export function noteContact(at = Date.now()): void {
  const current = read();
  if (current.lastContactAt !== null && at <= current.lastContactAt) return;
  write({ ...current, lastContactAt: at, drives: satiate(current.drives, ['company'], at) });
}

/**
 * Adds or refreshes concerns, by text.
 *
 * Matching on text rather than on an id is deliberate: a deliberation that raises the same
 * concern twice has not had a new thought, and the `visits` counter is what the novelty check in
 * `shouldDeliberate` reads. Giving each restatement a fresh row would fill the working set with
 * synonyms and make the loop permanently fascinated by its own repetitions.
 */
export function rememberConcerns(
  incoming: readonly { text: string; weight?: number; origin?: ImpulseKind }[],
  now = Date.now()
): ImpulseConcern[] {
  if (!incoming.length) return concerns();
  const current = read();
  const next = current.concerns.map((concern) => ({ ...concern }));
  for (const candidate of incoming) {
    const body = text(candidate.text, 300);
    if (!body) continue;
    const weight = Number.isFinite(Number(candidate.weight)) ? Math.min(1, Math.max(0, Number(candidate.weight))) : 0.6;
    const existing = next.find((concern) => concern.text === body);
    if (existing) {
      existing.weight = Math.max(existing.weight, weight);
      existing.updatedAt = now;
      existing.visits++;
      continue;
    }
    next.push({
      id: randomUUID(),
      text: body,
      weight,
      createdAt: now,
      updatedAt: now,
      visits: 1,
      origin: kindOf(candidate.origin),
    });
  }
  write({ ...current, concerns: next });
  return concerns();
}

export function resolveConcerns(ids: readonly string[], now = Date.now()): ImpulseConcern[] {
  if (!ids.length) return concerns();
  const current = read();
  write({ ...current, concerns: current.concerns.filter((concern) => !ids.includes(concern.id)), lastContactAt: current.lastContactAt });
  void now;
  return concerns();
}

/**
 * Weathers the working set.
 *
 * Concerns decay like drives and leave the set when they get light enough. A standing concern
 * nothing has refreshed for days is not a long-term goal, it is something the loop has stopped
 * being able to act on — and keeping it occupies a slot that a live one needs. A real goal is
 * re-raised by the world, which refreshes its weight.
 */
export const CONCERN_DECAY_PER_HOUR = 0.04;
export const CONCERN_FLOOR = 0.08;

export function weatherConcerns(now = Date.now()): ImpulseConcern[] {
  const current = read();
  if (!current.concerns.length) return [];
  const next = current.concerns
    .map((concern) => {
      const hours = Math.max(0, (now - concern.updatedAt) / 3_600_000);
      if (!hours) return concern;
      return { ...concern, weight: concern.weight * Math.pow(1 - CONCERN_DECAY_PER_HOUR, hours) };
    })
    .filter((concern) => concern.weight >= CONCERN_FLOOR);
  if (next.length === current.concerns.length && next.every((concern, index) => concern.weight === current.concerns[index].weight)) {
    return concerns();
  }
  write({ ...current, concerns: next });
  return concerns();
}

export function record(entry: Omit<ImpulseJournalEntry, 'id'> & { id?: string }): ImpulseJournalEntry {
  const normalized = normalizeEntry({ ...entry, id: entry.id ?? randomUUID() });
  if (!normalized) throw new Error('An impulse journal entry needs a time and an action.');
  const current = read();
  write({ ...current, journal: [normalized, ...current.journal] });
  return normalized;
}

/** Attaches a memory store's reference to an entry it accepted. */
export function attachMemory(id: string, memory: { store: string; ref: string }): void {
  const current = read();
  const entry = current.journal.find((row) => row.id === id);
  if (!entry) return;
  write({
    ...current,
    journal: current.journal.map((row) => (row.id === id ? { ...row, memory: { store: text(memory.store, 64), ref: text(memory.ref, 200) } } : row)),
  });
}

/**
 * Spend in the rolling hour before `now`, counted from the journal rather than from a counter.
 *
 * The journal is the only record that survives a restart, so a counter beside it would be a
 * second source of truth that disagrees with it after every crash — and disagrees in the
 * permissive direction, which is the wrong one for a budget. Counting is O(entries in an hour).
 */
export function spendSince(now = Date.now()): { deliberations: number; acts: number; speech: number } {
  const from = now - 3_600_000;
  const recent = read().journal.filter((entry) => entry.at >= from);
  return {
    deliberations: recent.filter((entry) => entry.deliberated).length,
    acts: recent.filter((entry) => entry.action === 'act').length,
    speech: recent.filter((entry) => entry.action === 'speak').length,
  };
}

export const lastDeliberationAt = (): number | null =>
  read().journal.find((entry) => entry.deliberated)?.at ?? null;

/** Wipes everything the loop has carried. For a person turning the feature off and meaning it. */
export function forget(): void {
  write(empty(Date.now()));
}

export const location = (): string => configPath;

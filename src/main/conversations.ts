import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from './privateState';

/**
 * Where conversations live between runs.
 *
 * They did not, before this. Threads were React state and nothing else — open the app tomorrow
 * and yesterday's work was gone, along with anything half-typed. The carbons on disk are the
 * record of what happened, not the app's memory of it, and a person who closes the window is not
 * asking to start again.
 *
 * The store is deliberately incurious about what a thread contains. It keeps an id, a title and a
 * timestamp so it can order and trim, and treats the rest as the renderer's business to shape.
 */

export interface StoredThread {
  id: string;
  title: string;
  createdAt: number;
  /** Everything else the renderer puts on a thread, carried through untouched. */
  [key: string]: unknown;
}

export interface StoredDraft {
  text: string;
  attachments: unknown[];
}

export interface ConversationsFile {
  version: 1;
  threads: StoredThread[];
  activeThreadId: string | null;
  pinned: unknown[];
  /** What was typed but not sent, by thread. Switching away should not throw it out. */
  drafts: Record<string, StoredDraft>;
}

const EMPTY: ConversationsFile = { version: 1, threads: [], activeThreadId: null, pinned: [], drafts: {} };

/**
 * Enough history to be a history, bounded so a year of use is not a file that takes a second to
 * parse at startup. The oldest go first, and only ever when the ceiling is reached.
 */
const MAX_THREADS = 200;

let storePath = join(homedir(), '.antimatter', 'conversations.json');
let cache: ConversationsFile | null = null;

export const useStorePath = (path: string): void => {
  storePath = path;
  cache = null;
};

export const location = (): string => storePath;

export function load(): ConversationsFile {
  if (cache) return cache;

  const ownsDirectory = migratePrivateDirectory(dirname(storePath));
  if (!existsSync(storePath)) {
    cache = { ...EMPTY };
    return cache;
  }
  if (ownsDirectory) migratePrivateFile(storePath);
  try {
    const parsed = JSON.parse(readFileSync(storePath, 'utf8')) as ConversationsFile;
    cache =
      parsed?.version === 1 && Array.isArray(parsed.threads)
        ? { ...EMPTY, ...parsed, drafts: parsed.drafts ?? {} }
        : { ...EMPTY };
  } catch (error) {
    // A corrupt store must not be a app that will not start. Say so and begin again.
    console.error('[conversations] unreadable store, starting empty:', error);
    cache = { ...EMPTY };
  }
  return cache;
}

export function save(next: Partial<ConversationsFile>): ConversationsFile {
  const current = load();
  const merged: ConversationsFile = { ...current, ...next, version: 1 };

  // Newest first, then trimmed: an old conversation is the one to lose, never a recent one.
  const ordered = [...merged.threads].sort(
    (a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
  );
  // A pinned conversation is never the one to lose: someone asked to keep it. Pins count toward
  // the ceiling, and the oldest unpinned conversations make the room.
  const pinned = (thread: StoredThread) => typeof thread.pinnedAt === 'number';
  const room = Math.max(0, MAX_THREADS - ordered.filter(pinned).length);
  const keep = new Set([...ordered.filter(pinned), ...ordered.filter((thread) => !pinned(thread)).slice(0, room)]);
  merged.threads = ordered.filter((thread) => keep.has(thread));

  // A draft for a thread that no longer exists is dead weight.
  const live = new Set(merged.threads.map((thread) => thread.id));
  merged.drafts = Object.fromEntries(
    Object.entries(merged.drafts ?? {}).filter(([id, draft]) => live.has(id) && (draft.text || draft.attachments?.length))
  );

  cache = merged;
  // Write then rename, so an interrupted save never truncates what was already there.
  writePrivateFileAtomic(storePath, JSON.stringify(merged));
  return merged;
}

/** For the settings page: where it is, and how big it has got. */
export function info(): { path: string; bytes: number; threads: number } {
  const current = load();
  let bytes = 0;
  try {
    bytes = existsSync(storePath) ? statSync(storePath).size : 0;
  } catch {
    bytes = 0;
  }
  return { path: storePath, bytes, threads: current.threads.length };
}

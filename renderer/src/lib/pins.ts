import type { Draft, PinnedConversation, Thread } from '../types';

/**
 * Two things can be pinned, and they are different things.
 *
 * A conversation is pinned as a whole: the thread carries the moment it was pinned, it leaves
 * Recent, and it stays at the top of its project until someone unpins it. A message is pinned as
 * a bookmark into its conversation — a `PinnedConversation` entry, which is the older of the two
 * and keeps its name — and the conversation stays in Recent, because a bookmark is not a request
 * to move anything.
 */

export const isPinnedThread = (thread: Pick<Thread, 'pinnedAt'>): boolean => typeof thread.pinnedAt === 'number';

/** Returns the same array when nothing changes, so pinning twice is not a re-render and a save. */
export function pinThread(threads: Thread[], threadId: string, now: number): Thread[] {
  const target = threads.find((thread) => thread.id === threadId);
  if (!target || isPinnedThread(target)) return threads;
  return threads.map((thread) => (thread.id === threadId ? { ...thread, pinnedAt: now } : thread));
}

export function unpinThread(threads: Thread[], threadId: string): Thread[] {
  const target = threads.find((thread) => thread.id === threadId);
  if (!target || !isPinnedThread(target)) return threads;
  return threads.map((thread) => {
    if (thread.id !== threadId) return thread;
    const { pinnedAt: _pinnedAt, ...rest } = thread;
    return rest;
  });
}

export type PinnedRow =
  | { kind: 'conversation'; thread: Thread; at: number }
  | { kind: 'message'; thread: Thread; entry: PinnedConversation; at: number };

export interface SidebarLists {
  /** Pinned conversations and pinned messages together, most recently pinned first. */
  pinned: PinnedRow[];
  /** Everything in the project that is not pinned as a whole, newest first. */
  recent: Thread[];
}

const lastContent = (thread: Thread) => thread.messages[thread.messages.length - 1]?.content ?? '';

/** What the sidebar lists for one project and one search, in the order it lists them. */
export function sidebarLists(
  threads: Thread[],
  pinnedMessages: PinnedConversation[],
  options: { projectId: string; query: string }
): SidebarLists {
  const query = options.query.trim().toLowerCase();
  const matches = (text: string) => !query || text.toLowerCase().includes(query);
  const inProject = threads.filter((thread) => thread.projectId === options.projectId);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));

  const conversations: PinnedRow[] = inProject
    .filter((thread) => isPinnedThread(thread) && matches(`${thread.title} ${lastContent(thread)}`))
    .map((thread) => ({ kind: 'conversation', thread, at: thread.pinnedAt! }));

  const messages: PinnedRow[] = pinnedMessages.flatMap((entry) => {
    const thread = byId.get(entry.threadId);
    if (!thread || thread.projectId !== options.projectId || !matches(`${thread.title} ${entry.snippet}`)) return [];
    return [{ kind: 'message' as const, thread, entry, at: entry.createdAt }];
  });

  return {
    pinned: [...conversations, ...messages].sort((a, b) => b.at - a.at),
    recent: inProject
      .filter((thread) => !isPinnedThread(thread) && matches(`${thread.title} ${lastContent(thread)}`))
      .sort((a, b) => b.createdAt - a.createdAt),
  };
}

/**
 * What comes back from the last session. An empty thread is the one the app makes at startup and
 * not worth restoring — unless someone typed into it or pinned it, which are both a person saying
 * they mean to come back. A pinned message whose conversation did not come back is dropped rather
 * than kept pointing at nothing.
 */
export function restorable(
  threads: Thread[],
  drafts: Record<string, Draft>,
  pinnedMessages: PinnedConversation[]
): { threads: Thread[]; pinned: PinnedConversation[] } {
  const kept = threads.filter((thread) => thread.messages.length > 0 || !!drafts[thread.id]?.text || isPinnedThread(thread));
  const ids = new Set(kept.map((thread) => thread.id));
  return { threads: kept, pinned: pinnedMessages.filter((entry) => ids.has(entry.threadId)) };
}

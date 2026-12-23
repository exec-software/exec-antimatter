/**
 * The notices the surface is currently carrying.
 *
 * Deliberately not part of the lattice. The arrangement is a document somebody saved; a notice is
 * a fact about right now. Putting one in the other would mean a virus warning from Tuesday comes
 * back when you reopen the view that was on screen when it happened, and the undo stack would
 * have opinions about an alert.
 *
 * Outside React for the same reason the registry is: the things that raise notices -- the harness,
 * the reload ledger, eventually the system itself -- are not components and must not have to be.
 */
import { type Level, type Notice, about, clear, flashingFor, homeless, levelFor, live, raise } from '../core/attention';
import { note } from './journal';

let notices: Notice[] = [];
let revision = 0;
const listeners = new Set<() => void>();

function publish(): void {
  revision += 1;
  for (const listener of listeners) listener();
}

/**
 * A number that changes whenever the notices do.
 *
 * This is what components subscribe to, rather than a derived list. `useSyncExternalStore`
 * compares snapshots by identity, so a getter that builds a fresh array every call -- which any
 * honest `filter` does -- re-renders forever. It took the surface down the first time: React
 * hit its update limit and unmounted the whole page, which is a spectacular failure mode for
 * code whose entire job is to report that something needs attention.
 *
 * A number is stable by construction, so there is nothing left to get wrong.
 */
export const attentionRevision = (): number => revision;

export const subscribeAttention = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const currentNotices = (): readonly Notice[] => notices;

export function raiseNotice(notice: Omit<Notice, 'at'> & { at?: number }): void {
  notices = raise(notices, { at: Date.now(), ...notice });
  publish();
  /* Into the one ordered stream as well, so a card going amber sits next to whatever caused it. */
  note('attention', notice.level === 'alert' ? 'error' : 'warn', notice.message, {
    key: notice.key, level: notice.level, escalate: notice.escalate,
  }, notice.subject);
  // Expiring notices need something to notice they expired; a notice with no end does not.
  if (notice.until !== undefined) {
    const delay = Math.max(notice.until - Date.now(), 0);
    window.setTimeout(() => {
      const before = notices.length;
      notices = live(notices, Date.now());
      if (notices.length !== before) publish();
    }, delay + 50);
  }
}

export function clearNotice(key: string): void {
  const before = notices.length;
  notices = clear(notices, key);
  if (notices.length !== before) publish();
}

export const noticesAbout = (subject: string): Notice[] => about(notices, subject, Date.now());
export const attentionFor = (subject: string): Level => levelFor(notices, subject, Date.now());
export const isFlashing = (subject: string): boolean => flashingFor(notices, subject, Date.now());
export const cornerNotices = (present: ReadonlySet<string>): Notice[] =>
  homeless(notices, present, Date.now());

/** For tests and for a surface being torn down. */
export function forgetNotices(): void {
  notices = [];
  publish();
}

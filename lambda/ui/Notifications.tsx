/**
 * The notification section: everything that has asked for attention, still there after it stopped.
 *
 * Components only -- see LAM-0006.
 *
 * ## Why this is not a second store
 *
 * It reads the journal. Every notice already goes into it -- `raiseNotice` writes one on the way
 * through, so that a card going amber sits in the ordered stream next to whatever caused it --
 * and a notification list is a lens onto that stream rather than a record of its own. Keeping a
 * separate list of notices-that-were would mean two answers to "what happened", which drift the
 * first time one of them is written to and the other is not.
 *
 * That is also what makes dismissal honest. Clearing a notice takes it off the cards and out of
 * the corner, because the condition stopped being worth interrupting over. It does not mean the
 * condition never existed, and a person who dismissed something at speed and wants to know what
 * it was has somewhere to look.
 *
 * ## Live versus past
 *
 * The live ones are drawn from the notice store, because those can still be acted on -- cleared,
 * or acknowledged to end an interruption. The rest come from the journal and are read-only by
 * construction: there is nothing to do to something that has already finished happening.
 */
import { useSyncExternalStore } from 'react';
import type { Notice } from '../core/attention';
import type { Entry } from '../core/journal';
import { attentionRevision, clearNotice, currentNotices, subscribeAttention } from './attention';
import { entries, journalRevision, subscribeJournal } from './journal';
import { CloseIcon } from './icons';

const COLOUR: Record<Notice['level'], string> = {
  notice: '196 142 36',
  alert: '198 54 44',
};

/** Journal levels map onto the two notice colours; anything quieter is drawn plain. */
const ENTRY_COLOUR: Record<string, string> = {
  error: COLOUR.alert,
  warn: COLOUR.notice,
};

function when(at: number): string {
  const seconds = Math.max(Math.round((Date.now() - at) / 1000), 0);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

function Row({ colour, message, at, subject, onClear, note }: {
  colour?: string; message: string; at: number; subject?: string;
  onClear?: () => void; note?: string;
}) {
  return (
    <li className="flex items-start gap-2 px-2 py-1.5" style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.12)' }}>
      <span
        aria-hidden="true"
        className="mt-[5px] h-1.5 w-1.5 shrink-0"
        style={{ background: colour ? `rgb(${colour})` : 'rgb(var(--lam-line) / 0.5)' }}
      />
      <span className="min-w-0 flex-1">
        <span className="block leading-snug">{message}</span>
        <span className="block lam-dim text-[10px]">
          {when(at)}
          {subject ? ` · ${subject}` : ''}
          {note ? ` · ${note}` : ''}
        </span>
      </span>
      {onClear && (
        <button
          type="button"
          aria-label="Dismiss"
          title="Dismiss"
          className="shrink-0 lam-dim hover:text-[rgb(var(--lam-accent))]"
          onClick={onClear}
        >
          <CloseIcon />
        </button>
      )}
    </li>
  );
}

export function Notifications() {
  // Subscribe to both revisions, derive during render: see `attentionRevision`.
  useSyncExternalStore(subscribeAttention, attentionRevision, () => 0);
  useSyncExternalStore(subscribeJournal, journalRevision, () => 0);

  const live = [...currentNotices()].reverse();
  const liveKeys = new Set(live.map((notice) => notice.key));
  /*
    The past: attention entries whose notice is no longer live. Filtered by key rather than by
    time, so a notice raised an hour ago and still standing stays in the live section where it can
    be acted on, instead of appearing twice.
  */
  const past = [...entries({ sources: ['attention'] })]
    .reverse()
    .filter((entry: Entry) => typeof entry.fields?.key !== 'string' || !liveKeys.has(entry.fields.key as string));

  if (!live.length && !past.length) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-center text-[11px] lam-dim">
        Nothing has asked for your attention.
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto text-[11px]">
      {live.length > 0 && (
        <>
          <div className="px-2 py-1 text-[10px] lam-dim" style={{ letterSpacing: '0.16em' }}>
            STANDING
          </div>
          <ul>
            {live.map((notice) => (
              <Row
                key={notice.key}
                colour={COLOUR[notice.level]}
                message={notice.message}
                at={notice.at}
                subject={notice.subject}
                note={notice.escalate && notice.escalate !== 'quiet' ? notice.escalate : undefined}
                onClear={() => clearNotice(notice.key)}
              />
            ))}
          </ul>
        </>
      )}
      {past.length > 0 && (
        <>
          <div className="px-2 py-1 text-[10px] lam-dim" style={{ letterSpacing: '0.16em' }}>
            EARLIER
          </div>
          <ul>
            {past.slice(0, 200).map((entry) => (
              <Row
                key={entry.seq}
                colour={ENTRY_COLOUR[entry.level]}
                message={entry.message}
                at={entry.at}
                subject={entry.subject}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

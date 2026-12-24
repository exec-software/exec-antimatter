/**
 * Notices with nowhere on the page to live.
 *
 * Components only -- see LAM-0006.
 *
 * Scope: universal. The corner is the *fallback*, not the destination. A notice about something
 * on the page belongs on that thing: a scan going amber turns the scanner's own card amber,
 * because the card is what the person already associates with that work and a corner message
 * makes them work out which card it meant.
 *
 * What lands here is what has nowhere better: notices about nothing in particular, and notices
 * about a card that is not currently on the page. The second case matters more than it looks --
 * closing a card does not make its condition stop being true, so the notice is promoted here
 * rather than silently discarded along with the thing it was attached to.
 */
import { useSyncExternalStore } from 'react';
import type { Notice } from '../core/attention';
import { recalling } from '../core/attention';
import { attentionRevision, clearNotice, cornerNotices, currentNotices, subscribeAttention } from './attention';
import { CloseIcon } from './icons';

const COLOUR: Record<Notice['level'], string> = {
  notice: '196 142 36',
  alert: '198 54 44',
};

function One({ notice }: { notice: Notice }) {
  return (
    <div
      role={notice.level === 'alert' ? 'alert' : 'status'}
      className="pointer-events-auto flex max-w-[380px] items-start gap-2 px-3 py-2 text-[11px]"
      style={{
        background: 'rgb(var(--lam-field))',
        boxShadow: `inset 0 0 0 1px rgb(${COLOUR[notice.level]} / 0.8)`,
      }}
    >
      <span
        aria-hidden="true"
        className="mt-[3px] h-2 w-2 shrink-0"
        style={{ background: `rgb(${COLOUR[notice.level]})` }}
      />
      <span className="min-w-0 flex-1 leading-snug">{notice.message}</span>
      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        className="shrink-0 lam-dim hover:text-[rgb(var(--lam-accent))]"
        onClick={() => clearNotice(notice.key)}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

/**
 * `present` is what the page is currently showing, so this can tell a notice that has a home
 * from one that does not. Passed in rather than read here: the surface knows what it is drawing
 * and the notice store deliberately does not.
 */
export function Notices({ present }: { present: ReadonlySet<string> }) {
  // Subscribe to the revision, then derive during render: see `attentionRevision`.
  useSyncExternalStore(subscribeAttention, attentionRevision, () => 0);
  const homeless = cornerNotices(present);
  /*
    A notice that pulled the surface back to the desktop is shown here even when it has a card on
    the page, which is the one exception to "a notice about something on the page belongs on that
    thing".

    Two reasons, and the second is the important one. The first is that an interruption owes the
    person a sentence: the view just moved under them, and a card quietly turning amber somewhere
    on the desktop does not explain why. The second is that dismissing it is the way back --
    clearing the notice is what ends the interruption and returns them to what they were doing,
    so without a dismiss button within reach the only route back is to wait out a timer. The
    corner is where a dismiss button already lives.
  */
  const asking = recalling(currentNotices(), Date.now());
  const notices = asking && !homeless.some((notice) => notice.key === asking.key)
    ? [...homeless, asking]
    : homeless;
  if (notices.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute bottom-2 right-2 z-[85] flex flex-col items-end gap-1"
      aria-live="polite"
    >
      {/* Newest nearest the corner: the thing just said is the thing being looked for. */}
      {[...notices].reverse().slice(0, 4).map((notice) => <One key={notice.key} notice={notice} />)}
      {notices.length > 4 && (
        <span className="pointer-events-none px-3 text-[10px] lam-dim">
          and {notices.length - 4} more
        </span>
      )}
    </div>
  );
}

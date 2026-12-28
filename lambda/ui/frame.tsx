/**
 * Spacing for the card's content and controls, plus the marks for an optional side pane.
 */

/**
 * The gap between the card's edge and its content.
 */
export const CARD_INSET = 3;

/**
 * The strip the card keeps for itself along its top edge, in pixels.
 *
 * Every card reserves it, whatever is inside: a clock, a reading, a whole application. The
 * controls live there and are invisible until the pointer arrives, so at rest it is a margin
 * rather than a title bar -- but it is always *there*, which is the point.
 *
 * It was an overlay before. On a card whose content stops short of its own edges that is
 * invisible and free, and on a card hosting an application that paints to its edges it is a
 * drag handle you cannot see, sitting on top of the application's own first row: you aim for
 * the card and hit a search box. Reserving the space costs every card twenty pixels and means
 * the handle is never underneath anything.
 *
 * Here rather than in the stylesheet because the card sets it inline: one number, read by the
 * one component that reserves the space, rather than a value a rule and a layout could disagree
 * about.
 */
export const CARD_CHROME = 20;

function Corner({ at }: { at: 'tl' | 'tr' | 'bl' }) {
  const line = '1px solid rgb(var(--lam-line))';
  const vertical = at[0] === 't' ? { top: 0, borderTop: line } : { bottom: 0, borderBottom: line };
  const horizontal = at[1] === 'l' ? { left: 0, borderLeft: line } : { right: 0, borderRight: line };
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute z-10 h-2.5 w-2.5"
      style={{ ...vertical, ...horizontal }}
    />
  );
}

/** The optional pane's marks. An atom card draws only its active resize grip. */
export function CornerMarks() {
  return (
    <span className="lam-corners" aria-hidden="true">
      <Corner at="tl" /><Corner at="tr" /><Corner at="bl" />
    </span>
  );
}

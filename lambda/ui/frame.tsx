/**
 * The card frame.
 *
 * Scope: universal. One frame, drawn by the card, worn by whatever is inside it -- a reading, a
 * clock, a buffer holding a game. A thing placed on the page should not have to know how a card
 * looks, and two things on the same page should not be able to disagree about it.
 *
 * Three corner marks and nothing joining them. People read a window there anyway, because the eye
 * closes a shape it has enough of -- see LAM-0002. That buys the quiet of drawing almost nothing
 * with the legibility of having drawn it all, and it makes no promise about what is inside, so a
 * card is free to be something a window never was.
 *
 * Three, not four, and they fade. The fourth corner is the resize grip, which the card draws
 * itself and only when resizing is possible -- a mark that means something beats a mark that is
 * merely symmetrical. And at rest the other three go too: the card settles to its content a
 * moment after it arrives, and the frame comes back when the pointer does. A boundary is a thing
 * you need while you are handling a card, not while you are reading one.
 *
 * The end of that road is a surface with no window on it anywhere -- not a borderless window, not
 * a window with the chrome hidden. No window.
 */
import type { ReactNode } from 'react';

/**
 * The gap between the frame and what it holds: a pencil line.
 *
 * Two earlier drafts were far too generous -- the first put a couple of centimetres round a
 * hosted buffer, and the frame became the subject. A card is a boundary, not a mount. What is
 * actually needed is the hair of space that stops content touching the marks.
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

export type CardFrame = 'corners' | 'none' | 'full';

function Corner({ at }: { at: 'tl' | 'tr' | 'bl' | 'br' }) {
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

/** The marks alone, for a caller that owns its own layout. */
export function CornerMarks() {
  return (
    <span className="lam-corners" aria-hidden="true">
      <Corner at="tl" /><Corner at="tr" /><Corner at="bl" />
    </span>
  );
}

/** The marks and the inset, for a caller that just wants a card. */
export function Framed({ frame = 'corners', children }: { frame?: CardFrame; children: ReactNode }) {
  return (
    <div
      className="relative h-full min-h-0 w-full min-w-0"
      style={{
        padding: CARD_INSET,
        border: frame === 'full' ? '1px solid rgb(var(--lam-line))' : undefined,
      }}
    >
      {frame === 'corners' && <CornerMarks />}
      <div className="h-full min-h-0 w-full min-w-0 overflow-hidden">{children}</div>
    </div>
  );
}

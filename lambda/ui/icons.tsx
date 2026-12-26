/**
 * Lambda's glyphs.
 *
 * One file, so the set stays a set. Iconography is the part of an interface people learn once and
 * then read without looking, which only works if every glyph was drawn to the same rules -- a
 * borrowed icon beside a bespoke one reads as a mistake even when nobody can say why.
 *
 * The rules, from LAM-0002: flat geometric shapes, thin lines, concentric rings, nothing rounded
 * off, no fills except where a fill is the meaning. Everything is one stroke weight on a 16-unit
 * grid and inherits `currentColor`, so a glyph is dim, lit, or accented purely by the text colour
 * around it. Squared caps rather than round: this is drafting, not handwriting.
 */
import type { ReactNode } from 'react';

function Glyph({ children, label }: { children: ReactNode; label: string }) {
  return (
    <svg
      viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="square" strokeLinejoin="miter"
    >
      <title>{label}</title>
      {children}
    </svg>
  );
}

export const UndoIcon = () => (
  <Glyph label="Undo">
    <path d="M2.5 6.5h7a3.5 3.5 0 0 1 0 7H6" />
    <path d="M5.5 3.5 2.5 6.5l3 3" />
  </Glyph>
);

export const RedoIcon = () => (
  <Glyph label="Redo">
    <path d="M13.5 6.5h-7a3.5 3.5 0 0 0 0 7H10" />
    <path d="M10.5 3.5l3 3-3 3" />
  </Glyph>
);

/** Two cards closing on each other. The gesture, drawn literally. */
/**
 * Four loose cards, which is what the desktop is.
 *
 * Not a house. A house is the web's icon for "the page you started on", and this key does not go
 * to a start page -- it sets what is full screen aside and shows the person their own desktop,
 * with their cards where they left them. Drawing a house would promise a destination; four
 * rectangles with space between them promise the arrangement, which is the actual thing behind
 * the key.
 *
 * Deliberately not the snap glyph's two panes meeting. That one is about cards joining; this one
 * is about them being apart, so the gaps carry the meaning and are drawn wide enough to survive
 * fourteen pixels.
 */
export const HomeIcon = () => (
  <Glyph label="Desktop">
    <rect x="1.5" y="2.5" width="5" height="4.5" />
    <rect x="9.5" y="2.5" width="5" height="4.5" />
    <rect x="1.5" y="9" width="5" height="4.5" />
    <rect x="9.5" y="9" width="5" height="4.5" />
  </Glyph>
);

/**
 * A bell, flattened.
 *
 * The one place a literal metaphor earns its place: a bell is what everything else calls this, so
 * drawing anything cleverer would make the person learn a private word for a thing they already
 * know. Wide and shallow rather than tall, because at fourteen pixels a tall bell is a blob with
 * a dot under it.
 */
export const BellIcon = () => (
  <Glyph label="Notifications">
    <path d="M4 10.5V7a4 4 0 0 1 8 0v3.5" />
    <path d="M2.5 10.5h11" />
    <path d="M6.8 12.5a1.4 1.4 0 0 0 2.4 0" />
  </Glyph>
);

export const SnapIcon = () => (
  <Glyph label="Snap">
    <rect x="1.5" y="4.5" width="5" height="7" />
    <rect x="9.5" y="4.5" width="5" height="7" />
    <path d="M7.2 8h1.6" />
  </Glyph>
);

/**
 * A nucleus and one orbit.
 *
 * It had two crossed orbits, which is the more obvious drawing of an atom and completely
 * illegible at fourteen pixels -- the strokes cross four times inside a few pixels and the whole
 * thing reads as a smudge. One ellipse, which is also what `AtomIndicator` already draws.
 */
export const ReactorIcon = () => (
  <Glyph label="Reactor">
    <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
    <ellipse cx="8" cy="8" rx="6.5" ry="3.2" transform="rotate(-20 8 8)" />
  </Glyph>
);

/** Saved arrangements: a page with one of them chosen. */
export const ArrangementsIcon = () => (
  <Glyph label="Arrangements">
    <rect x="1.5" y="2.5" width="5.5" height="4.5" />
    <rect x="9" y="2.5" width="5.5" height="4.5" />
    <rect x="1.5" y="9" width="5.5" height="4.5" />
    <rect x="9" y="9" width="5.5" height="4.5" fill="currentColor" stroke="none" opacity="0.5" />
  </Glyph>
);

/** A prompt. What you type into, rather than what you click. */
export const CommandsIcon = () => (
  <Glyph label="Commands">
    <path d="M3 4.5 6.5 8 3 11.5" />
    <path d="M8 12h5" />
  </Glyph>
);

/** A gear as a ring with notches, because this set does not do cogs. */
export const SettingsIcon = () => (
  <Glyph label="Settings">
    <circle cx="8" cy="8" r="3" />
    <circle cx="8" cy="8" r="6" strokeDasharray="2 2.6" />
  </Glyph>
);

export const SplitAcrossIcon = () => (
  <Glyph label="Split across">
    <rect x="1.5" y="2.5" width="13" height="11" />
    <path d="M8 2.5v11" />
  </Glyph>
);

export const SplitDownIcon = () => (
  <Glyph label="Split down">
    <rect x="1.5" y="2.5" width="13" height="11" />
    <path d="M1.5 8h13" />
  </Glyph>
);

export const CloseRegionIcon = () => (
  <Glyph label="Close region">
    <rect x="1.5" y="2.5" width="13" height="11" />
    <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
  </Glyph>
);

/**
 * One rectangle becoming three: the card gives its pieces back to the page.
 *
 * Drawn as the thing after rather than the thing before, because that is what the person is
 * asking for -- and a single rectangle would have read as "group", which is the opposite.
 */
export const BreakApartIcon = () => (
  <Glyph label="Break apart">
    <rect x="1.5" y="2.5" width="5" height="11" />
    <rect x="9.5" y="2.5" width="5" height="4" />
    <rect x="9.5" y="9.5" width="5" height="4" />
  </Glyph>
);

/** Corner brackets: the card takes the whole surface. */
export const FullScreenIcon = () => (
  <Glyph label="Full screen">
    <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />
  </Glyph>
);

/*
 * Window controls.
 *
 * Only ever shown on a consumer desktop, and only when Antimatter is drawing its own frame: on
 * Anomalous there is no window to minimise, because the surface is the window. They are drawn to
 * the same rules as everything else here rather than borrowed from the host, because a card and
 * the frame around it should not look like they came from different decades.
 */
export const MinimiseIcon = () => (
  <Glyph label="Minimise"><path d="M3 8h10" /></Glyph>
);

export const MaximiseIcon = () => (
  <Glyph label="Maximise"><rect x="3.5" y="3.5" width="9" height="9" /></Glyph>
);

export const RestoreIcon = () => (
  <Glyph label="Restore">
    <rect x="3.5" y="5.5" width="7" height="7" />
    <path d="M5.5 3.5h7v7" />
  </Glyph>
);

export const CloseIcon = () => (
  <Glyph label="Close"><path d="M4 4l8 8M12 4l-8 8" /></Glyph>
);

/** Always on top: the pin a window manager gives you, and the one a card gives you over the stage. */
export const AboveIcon = () => (
  <Glyph label="Keep above">
    <path d="M8 13V7" />
    <path d="M4.5 7h7l-1.5-3.5h-4L4.5 7z" />
  </Glyph>
);

/** Two full-screen things, side by side. */
export const StageSplitIcon = () => (
  <Glyph label="Full screen split">
    <rect x="1.5" y="3.5" width="5.5" height="9" />
    <rect x="9" y="3.5" width="5.5" height="9" />
  </Glyph>
);

/** One full-screen thing with another kept in the corner. */
export const StagePipIcon = () => (
  <Glyph label="Picture in picture">
    <rect x="1.5" y="3.5" width="13" height="9" />
    <rect x="8.5" y="7.5" width="5" height="4" fill="currentColor" stroke="none" opacity="0.45" />
  </Glyph>
);

/** Instruments: a gauge. What you look at when you want to know what the machine is doing. */
export const InstrumentsIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
    <path d="M2.5 11a5.5 5.5 0 1 1 11 0" />
    <path d="M8 11 10.5 7" strokeLinecap="round" />
    <path d="M2.5 11h2M11.5 11h2" strokeLinecap="round" />
  </svg>
);

/** Roll up, or unroll: a chevron that points the way the card is about to go. */
export const RollIcon = ({ rolled }: { rolled: boolean }) => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.3"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={rolled ? 'M4.5 6.5 8 10l3.5-3.5' : 'M4.5 9.5 8 6l3.5 3.5'} />
  </svg>
);

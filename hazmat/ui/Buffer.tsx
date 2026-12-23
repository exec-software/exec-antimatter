/**
 * A card that hosts a buffer.
 *
 * Scope: universal. This is the shape of the problem Anomalous has to solve and the reason Doom
 * was worth doing first: a surface made of cards still has to host things it did not draw and
 * cannot style -- a game, a render handle, a video decoder, a foreign application. Traditionally
 * those get a window, because a window is a rectangle an operating system hands to a program and
 * then stops arguing with. There are no windows here, so the card has to do that job.
 *
 * What a buffer needs is exactly three things: a rectangle, a guarantee nobody will draw inside
 * it, and a way to be told it has been resized. What it must not need is any cooperation with the
 * theme, because it cannot cooperate -- an iframe with an opaque origin is not going to read a CSS
 * variable, and neither is a GPU.
 *
 * So: the card keeps its border and its chrome, the buffer gets an inset rectangle inside that
 * border, and the two never touch. The inset is the whole design. It is what makes a hosted thing
 * read as hosted rather than as a card that has gone wrong, and it is what gives the card
 * somewhere to put a title and controls without drawing over somebody else's pixels.
 */
import type { CSSProperties, ReactNode } from 'react';

export interface BufferProps {
  /** What is in here. Drawn by the card, in the card's type, because the buffer cannot. */
  label?: string;
  /**
   * Width over height, if the buffer has one it insists on. Letterboxed inside the inset rather
   * than stretched: a render buffer that is stretched is a render buffer that is wrong.
   */
  aspect?: number;
  /** Card controls, in the card's language. Hidden until the pointer is over the card. */
  controls?: ReactNode;
  /** A line under the buffer. Errors, saves, whatever the thing inside cannot say for itself. */
  status?: ReactNode;
  children: ReactNode;
}

/**
 * The inset.
 *
 * Roughly a couple of centimetres when the card has the whole surface, and proportionally less on
 * a small one, which is the behaviour you want from a margin: generous where there is room,
 * never so large on a small card that the buffer disappears into its own frame.
 */
export const BUFFER_INSET = 'clamp(10px, 3.2%, 46px)';

export function Buffer({ label, aspect, controls, status, children }: BufferProps) {
  const inner: CSSProperties = aspect
    ? { aspectRatio: String(aspect), maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto' }
    : { width: '100%', height: '100%' };

  return (
    <section
      className="group/buffer relative flex h-full min-h-0 w-full flex-col"
      style={{ border: '1px solid rgb(var(--haz-line) / 0.5)', background: 'rgb(var(--haz-field))' }}
    >
      {(label || controls) && (
        <header
          className="flex shrink-0 items-center gap-2 px-3 pt-2 text-[10px] uppercase haz-dim"
          style={{ letterSpacing: '0.16em' }}
        >
          <span className="truncate">{label}</span>
          <span className="ml-auto flex items-center gap-1 opacity-0 transition-opacity group-hover/buffer:opacity-100">
            {controls}
          </span>
        </header>
      )}
      {/*
        The rectangle. Nothing of the card's is drawn inside it -- no overlay, no gradient, no
        hover state -- because the thing in it has no way to accommodate any of that.
      */}
      <div
        className="flex min-h-0 flex-1 items-center justify-center"
        style={{ padding: BUFFER_INSET }}
      >
        <div className="relative min-h-0 overflow-hidden" style={inner}>
          {children}
        </div>
      </div>
      {status && (
        <footer className="shrink-0 px-3 pb-2 text-[10px] leading-relaxed haz-dim">{status}</footer>
      )}
    </section>
  );
}

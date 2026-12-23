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
 */
import type { CSSProperties, ReactNode } from 'react';

/**
 * How the card marks its edge.
 *
 * `corners` is the house frame and the default: four marks, nothing joining them. A closed
 * rectangle around a hosted thing reads as a window, which is the one thing this interface is an
 * argument against -- the eye finds a title bar that is not there and waits for controls that do
 * not exist. Four corners do the whole job a border does, which is to say where the card ends,
 * and do not make a promise about what is inside.
 *
 * `none` is for a buffer that is its own edge. `full` exists because somebody will want it.
 *
 * Scope: desktop, eventually. The module API will let a package pick its frame and ship its own,
 * so an application can look like itself inside a card without drawing a window. This enum is
 * where that choice will land.
 */
export type BufferFrame = 'corners' | 'none' | 'full';

export interface BufferProps {
  /** What is in here. Drawn by the card, in the card's type, because the buffer cannot. */
  label?: string;
  /**
   * Width over height, if the buffer has one it insists on. Letterboxed inside the inset rather
   * than stretched: a render buffer that is stretched is a render buffer that is wrong.
   */
  aspect?: number;
  frame?: BufferFrame;
  /** Card controls, in the card's language. Hidden until the pointer is over the card. */
  controls?: ReactNode;
  /** A line under the buffer. Errors, saves, whatever the thing inside cannot say for itself. */
  status?: ReactNode;
  children: ReactNode;
}

/**
 * The inset.
 *
 * Small on purpose. An earlier draft gave the buffer a couple of centimetres of air and it was
 * abrasive -- the frame became the subject and the thing being hosted looked quarantined. What is
 * actually needed is enough margin that the buffer is not touching the corner marks, which for a
 * 640x480 frame is ten or fifteen pixels, and proportional between those on cards either side of
 * that size.
 */
export const BUFFER_INSET = 'clamp(8px, 1.6%, 16px)';

/**
 * One corner. Two edges of a rectangle that is not there.
 *
 * Drawn exactly as the card's own resize corner is drawn -- same weight, same colour, same
 * twelve pixels -- because that mark is already the card language here, and a hosted buffer
 * should wear the card's clothes rather than arrive in its own.
 */
function Corner({ at }: { at: 'tl' | 'tr' | 'bl' | 'br' }) {
  const line = '1px solid rgb(var(--haz-line))';
  const vertical = at[0] === 't' ? { top: 0, borderTop: line } : { bottom: 0, borderBottom: line };
  const horizontal = at[1] === 'l' ? { left: 0, borderLeft: line } : { right: 0, borderRight: line };
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute h-3 w-3"
      style={{ ...vertical, ...horizontal }}
    />
  );
}

export function Buffer({ label, aspect, frame = 'corners', controls, status, children }: BufferProps) {
  const inner: CSSProperties = aspect
    ? { aspectRatio: String(aspect), maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto' }
    : { width: '100%', height: '100%' };

  return (
    <section
      className="group/buffer relative flex h-full min-h-0 w-full flex-col"
      style={frame === 'full' ? { border: '1px solid rgb(var(--haz-line))' } : undefined}
    >
      {frame === 'corners' && (
        <>
          <Corner at="tl" /><Corner at="tr" /><Corner at="bl" /><Corner at="br" />
        </>
      )}

      {(label || controls) && (
        <header
          className="relative z-10 flex shrink-0 items-center gap-2 px-3 pt-1.5 text-[10px] uppercase haz-dim"
          style={{ letterSpacing: '0.16em' }}
        >
          <span className="truncate">{label}</span>
          <span className="ml-auto flex items-center gap-2 opacity-0 transition-opacity group-hover/buffer:opacity-100">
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
        <footer className="relative z-10 shrink-0 px-3 pb-1.5 text-[10px] leading-relaxed haz-dim">
          {status}
        </footer>
      )}
    </section>
  );
}

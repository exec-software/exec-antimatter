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
 * The frame is not drawn here. The card draws it (`lambda/ui/frame.tsx`), for every card, so that
 * a hosted thing and a clock cannot disagree about what a card looks like. What is left here is
 * the part that is specific to hosting: a label and controls the buffer cannot draw for itself, a
 * rectangle nothing else writes into, and a line underneath for what it cannot say.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface BufferProps {
  /** What is in here. Drawn by the card, in the card's type, because the buffer cannot. */
  label?: string;
  /**
   * Width over height, if the buffer has one it insists on. Letterboxed inside the card rather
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
 * Fit a box of a fixed ratio inside the space there is, in pixels, measured.
 *
 * Done with a ResizeObserver rather than `aspect-ratio` and a pair of `max-` rules. CSS will do
 * this right up until the moment the element has no definite size to resolve against, and then it
 * falls back to the content's intrinsic size -- which for an iframe is 300 by 150, a number from
 * 1996 that has nothing to do with anything. That was the bug: the game sat at 300 pixels wide
 * however large its card got, because the card's size never reached it.
 *
 * Measuring also provides the thing a buffer actually needs, which CSS cannot give it: a moment
 * at which it has been resized. Right now the frame's own styles follow the element, but anything
 * holding a real render target -- a GPU surface, a video decoder -- has to be *told*, and this is
 * where that message will go.
 */
function useFitted(aspect: number | undefined) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const element = box.current;
    if (!element || !aspect) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      // Whichever axis runs out first decides, so the ratio is never broken to fill the space.
      const fitted = width / height > aspect
        ? { width: Math.floor(height * aspect), height: Math.floor(height) }
        : { width: Math.floor(width), height: Math.floor(width / aspect) };
      setSize((previous) => (previous
        && previous.width === fitted.width && previous.height === fitted.height
        ? previous
        : fitted));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [aspect]);

  return { box, size };
}

export function Buffer({ label, aspect, controls, status, children }: BufferProps) {
  const { box, size } = useFitted(aspect);
  const inner = aspect
    ? { width: size ? `${size.width}px` : '100%', height: size ? `${size.height}px` : '100%' }
    : { width: '100%', height: '100%' };

  return (
    <section className="group/buffer relative flex h-full min-h-0 w-full flex-col">
      {(label || controls) && (
        <header
          className="flex shrink-0 items-center gap-2 px-1 pb-1 text-[10px] uppercase lam-dim"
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
      <div ref={box} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
        <div className="relative shrink-0 overflow-hidden" style={inner}>
          {children}
        </div>
      </div>

      {status && (
        <footer className="shrink-0 px-1 pt-1 text-[10px] leading-relaxed lam-dim">{status}</footer>
      )}
    </section>
  );
}

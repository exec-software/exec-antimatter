/**
 * The album: what you just flicked onto.
 *
 * Components only -- see LAM-0006.
 *
 * ## Why a hotkey needs a picture
 *
 * Changing arrangement with a chord is useless without one. The whole premise of the overview is
 * that you recognise an arrangement by its shape before you remember its name (see `Views.tsx`),
 * and a flick that changes the surface silently asks you to work out where you are from the
 * surface itself -- which is exactly the thing a person flicking is trying to avoid. Every
 * desktop that has this gesture shows the same thing while you hold the key, for the same reason.
 *
 * So: the shape you landed on, the ones either side of it, its name, and what it is for. It
 * fades after a moment and takes no clicks -- it is a report, not a control. The overview is the
 * control, and it is one chord away.
 *
 * ## Why it reads the store rather than being told
 *
 * It is handed only a counter, which the shell bumps on every press. What it draws comes from
 * the store, so it shows where you actually are rather than where the press that opened it
 * meant to go. Those differ: holding the chord sends presses faster than this can re-render, and
 * a switcher that reported intentions instead of outcomes would lie precisely when it is being
 * leant on hardest.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLatticeStore } from './lattice-state';
import { Schematic } from './Schematic';

/** How long it stays after the last press. Long enough to read a name, short enough not to nag. */
const LINGER = 1600;

/** At most this many shapes at once: beyond it the strip stops being glanceable. */
const SHOWN = 5;

export function Album({ at }: { at: number }) {
  const { views, activeId } = useLatticeStore();
  const [showing, setShowing] = useState(false);

  useEffect(() => {
    // Nothing has been flicked yet. Without this the switcher greets every fresh window.
    if (at === 0) return undefined;
    setShowing(true);
    const timer = setTimeout(() => setShowing(false), LINGER);
    // Each press restarts the clock rather than queueing another dismissal, so holding the chord
    // keeps it up and letting go starts the one countdown that matters.
    return () => clearTimeout(timer);
  }, [at]);

  const index = Math.max(views.findIndex((view) => view.id === activeId), 0);
  const active = views[index];

  /*
    A window centred on where you are -- except when the whole shelf fits, where it is the shelf
    in its own order. Windowing a shelf of three into five slots would draw some of them twice,
    and the same shape appearing in two places is worse than no strip at all.
  */
  const strip = useMemo(() => {
    if (views.length <= SHOWN) return views;
    const half = Math.floor(SHOWN / 2);
    const count = views.length;
    return Array.from({ length: SHOWN }, (_, slot) =>
      views[((index + slot - half) % count + count) % count]);
  }, [views, index]);

  if (!showing || !active || views.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute bottom-10 left-1/2 z-[88] flex -translate-x-1/2 flex-col items-center"
      aria-live="polite"
    >
      <div
        className="lam-arriving flex flex-col items-center gap-2 px-4 py-3"
        style={{
          background: 'rgb(var(--lam-field) / 0.96)',
          boxShadow: 'inset 0 0 0 1px rgb(var(--lam-line) / 0.6)',
          backdropFilter: 'blur(3px)',
        }}
      >
        <div className="flex items-end gap-2">
          {strip.map((view, slot) => {
            const here = view.id === activeId;
            return (
              <div
                key={`${view.id}-${slot}`}
                style={{
                  width: here ? 104 : 64,
                  aspectRatio: '16 / 10',
                  border: `1px solid rgb(var(--lam-${here ? 'accent' : 'line'}) / ${here ? 0.9 : 0.3})`,
                  background: 'rgb(var(--lam-field))',
                  opacity: here ? 1 : 0.5,
                }}
              >
                <div className="h-full w-full p-1">
                  <Schematic cell={view.lattice.root} />
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex max-w-[320px] flex-col items-center gap-0.5 text-center">
          <span className="truncate text-[12px] lam-ink">{active.name}</span>
          {active.note && (
            <span className="line-clamp-2 text-[10px] leading-snug lam-dim">{active.note}</span>
          )}
          {views.length > 1 && (
            <span className="text-[10px] lam-dim" style={{ letterSpacing: '0.08em' }}>
              {index + 1} of {views.length}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Showing that something was just replaced.
 *
 * Scope: universal. Hot swapping is not a background convenience here -- it is how the system is
 * developed and, on Anomalous, how it runs. It will be seen constantly, by a person watching an
 * agent work, so it should read as an event rather than as a flicker somebody has to catch.
 *
 * It does real work too. When a model is rewriting an interface, the question a person asks most
 * is "what just changed", and a surface that answers without being asked spares them the
 * diffing-two-screens-in-your-head that makes watching an agent exhausting. The animation is a
 * report, which is the standard every other piece of motion here is held to.
 *
 * Deliberately at no particular scale. The hook takes a generation from whatever was rebound --
 * one label, a card, a region, a whole desktop -- because the mechanism does not care how big the
 * thing was and neither should the way it is reported.
 */
import { useEffect, useRef, useState } from 'react';
import { reloads, subscribeReloads } from './reloads';

/** Long enough to be seen, short enough to survive being seen many times a minute. */
const SHOWN_FOR = 950;

/**
 * True for a moment after `generation` changes.
 *
 * Never true on first mount. A card appearing is already reported -- it animates in -- and a
 * surface that also flashed "replaced" on everything it drew at startup would be crying wolf
 * before anybody had changed anything.
 */
export function useSwapped(generation: number): boolean {
  const seen = useRef<number | null>(null);
  const [swapped, setSwapped] = useState(false);

  useEffect(() => {
    if (seen.current === null) { seen.current = generation; return; }
    if (seen.current === generation) return;
    seen.current = generation;
    setSwapped(true);
    const timer = window.setTimeout(() => setSwapped(false), SHOWN_FOR);
    return () => window.clearTimeout(timer);
  }, [generation]);

  return swapped;
}

/**
 * True for a moment after anything at all was replaced.
 *
 * The companion to `useSwapped`, and needed because the two ways code arrives report themselves
 * differently. Re-registering an atom bumps its generation, so that card can say precisely that
 * *it* changed. But editing a components-only module gets true Fast Refresh -- the component is
 * replaced in place, with its state intact, and nothing is re-registered -- so the generation
 * never moves and the most common kind of edit would have gone unreported.
 *
 * So the ledger drives this one. It sees every update the transport delivers, which is the whole
 * truth about what arrived, and it cannot say which card was affected. That is the honest answer
 * rather than a shortcoming: when a module is replaced, the thing that changed is the surface,
 * and reporting it at the surface's own scale is better than guessing at a card's.
 *
 * Which is also the point about scale. The same mechanism reports one label and a whole desktop,
 * because the mechanism does not care how big the thing was.
 */
export function useSurfaceSwapped(): boolean {
  const seen = useRef(reloads().length);
  const [swapped, setSwapped] = useState(false);

  useEffect(() => subscribeReloads(() => {
    const ledger = reloads();
    const fresh = ledger.slice(seen.current);
    seen.current = ledger.length;
    // Only successful swaps are celebrated. A failure is reported in words, where it can say
    // what went wrong -- a flash that means "something broke" is a flash nobody can act on.
    if (!fresh.some((event) => event.outcome === 'swapped')) return;
    setSwapped(true);
    window.setTimeout(() => setSwapped(false), SHOWN_FOR);
  }), []);

  return swapped;
}

import { useEffect, useRef, useState } from 'react';
import type { SourceReadiness } from '../../types';

/**
 * How often to ask the selected source whether it is ready.
 *
 * A load measured in minutes does not need a fast poll, and each one is an HTTP round trip to a
 * machine that is busy doing something far more important. Four seconds is short enough that the
 * overlay lifts while someone is still looking at it.
 */
const POLL_MS = 4_000;

/** Until the first answer arrives, assume nothing — and `unknown` is the state that blocks nothing. */
const UNKNOWN: SourceReadiness = { state: 'unknown' };

export interface SourceReadinessResult {
  readiness: SourceReadiness;
  /** When the source was first seen loading, for an elapsed clock. Null unless it is loading. */
  loadingSince: number | null;
}

/**
 * Polls one source's readiness for as long as it is selected.
 *
 * Every failure resolves to `unknown` rather than throwing. This drives a gate over the whole
 * window, so the only safe direction to fail in is open: a bug here should cost a missing overlay,
 * never an app someone cannot type into.
 */
export function useSourceReadiness(providerId: string | undefined): SourceReadinessResult {
  const [readiness, setReadiness] = useState<SourceReadiness>(UNKNOWN);
  const [loadingSince, setLoadingSince] = useState<number | null>(null);
  // Kept in a ref so the effect does not have to re-run — and re-poll — on every state change.
  const since = useRef<number | null>(null);

  useEffect(() => {
    if (!providerId) {
      since.current = null;
      setReadiness(UNKNOWN);
      setLoadingSince(null);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      let next: SourceReadiness = UNKNOWN;
      try {
        next = await window.electronAPI.providers.readiness(providerId);
      } catch (error) {
        // A source that has just been deleted, or a main process mid-reload. Neither is a reason
        // to hold the window shut.
        console.error('Could not read source readiness:', error);
      }
      if (cancelled) return;

      // Anchor the clock to the first sighting, not to this poll, so it survives re-renders and
      // reports the real wait rather than restarting every four seconds.
      if (next.state === 'loading') since.current ??= Date.now();
      else since.current = null;

      setReadiness(next);
      setLoadingSince(since.current);
      timer = window.setTimeout(poll, POLL_MS);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [providerId]);

  return { readiness, loadingSince };
}

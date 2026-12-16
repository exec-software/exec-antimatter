import { useCallback, useEffect, useRef, useState } from 'react';
import { EXAMPLE_ABLATION_PAIR, type AblationLoadedReport } from '../../../../../src/api/ablationStudio';

/** Which slot of the comparison a report belongs to. The slot decides what a delta is against. */
export type AblationSlot = 'baseline' | 'candidate';

/**
 * The two reports under comparison, and how they arrived.
 *
 * Session state, not a document store: a report is inert data the person brought to this
 * screen, and keeping it in the component's own state is what stops the studio from growing
 * a persistence layer — and a path on disk — for files whose whole role is to be read once.
 * The bundled example pair is loaded through the same state, so the first-launch workflow is
 * the workflow after an import.
 */
export function useAblationReports() {
  const [baseline, setBaseline] = useState<AblationLoadedReport | null>(null);
  const [candidate, setCandidate] = useState<AblationLoadedReport | null>(null);
  const [busy, setBusy] = useState<AblationSlot | null>(null);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const importReport = useCallback(async (slot: AblationSlot) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (alive.current) {
      setBusy(slot);
      setError('');
    }
    try {
      // Cancel resolves null and is not an error; every other failure is a sentence from main
      // about the file itself — missing, oversized, malformed, not a report this studio reads.
      const loaded = await window.electronAPI.ablationStudio.choose();
      if (loaded && alive.current) {
        if (slot === 'baseline') setBaseline(loaded);
        else setCandidate(loaded);
      }
    } catch (cause) {
      if (alive.current) {
        setError(cause instanceof Error ? cause.message : 'That report could not be imported.');
      }
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(null);
    }
  }, []);

  const loadExample = useCallback(() => {
    setError('');
    setBaseline(EXAMPLE_ABLATION_PAIR.baseline);
    setCandidate(EXAMPLE_ABLATION_PAIR.candidate);
  }, []);

  const clearSlot = useCallback((slot: AblationSlot) => {
    setError('');
    if (slot === 'baseline') setBaseline(null);
    else setCandidate(null);
  }, []);

  const clear = useCallback(() => {
    setError('');
    setBaseline(null);
    setCandidate(null);
  }, []);

  return { baseline, candidate, busy, error, setError, importReport, loadExample, clearSlot, clear };
}

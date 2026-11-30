import { useCallback, useEffect, useRef, useState } from 'react';
import type { ImageGenerationProfile, ImageGenerationState } from '../../../../../src/api/imageGeneration';

/** The profile and jobs use one subscription in both Models and the Image universe. */
export function useImageGeneration(enabled = true) {
  const [state, setState] = useState<ImageGenerationState | null>(null);
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const api = typeof window === 'undefined' ? undefined : window.electronAPI?.imageGeneration;
    if (!enabled || !api?.state) { setState(null); return () => { mounted.current = false; }; }
    const request = ++epoch.current;
    void api.state().then((next) => {
      if (mounted.current && epoch.current === request) { setState(next); setError(''); }
    }).catch((cause: unknown) => { if (mounted.current && epoch.current === request) { setError(cause instanceof Error ? cause.message : 'Could not read the image profile.'); } });
    const unsubscribe = api.onChanged((next) => { ++epoch.current; if (mounted.current) { setState(next); } });
    return () => { ++epoch.current; mounted.current = false; unsubscribe(); };
  }, [enabled]);
  const configure = useCallback(async (profile: ImageGenerationProfile) => {
    if (!enabled) { throw new Error('Image profiles are unavailable in this picker.'); }
    // The broadcast may overtake this response; it contains the same saved profile and newer jobs.
    const request = ++epoch.current;
    const next = await window.electronAPI.imageGeneration.configure(profile);
    if (mounted.current && epoch.current === request) { setState(next); setError(''); }
    return next.profile;
  }, [enabled]);
  const perform = useCallback(async (operation: () => Promise<ImageGenerationState>) => {
    const request = ++epoch.current;
    const next = await operation();
    if (mounted.current && epoch.current === request) { setState(next); }
    return next;
  }, []);
  return { state: enabled ? state : null, error: enabled ? error : '', configure, perform };
}

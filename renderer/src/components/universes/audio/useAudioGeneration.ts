import { useCallback, useEffect, useRef, useState } from 'react';
import type { AudioGenerationProfile, AudioGenerationState } from '../../../../../src/api/audioGeneration';

export function useAudioGeneration(enabled = true) {
  const [state, setState] = useState<AudioGenerationState | null>(null);
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const api = typeof window === 'undefined' ? undefined : window.electronAPI?.audioGeneration;
    if (!enabled || !api?.state) { setState(null); return () => { mounted.current = false; }; }
    const request = ++epoch.current;
    void api.state().then((next) => {
      if (mounted.current && epoch.current === request) { setState(next); setError(''); }
    }).catch((cause: unknown) => {
      if (mounted.current && epoch.current === request) { setError(cause instanceof Error ? cause.message : 'Could not read audio profiles.'); }
    });
    const unsubscribe = api.onChanged((next) => { ++epoch.current; if (mounted.current) { setState(next); setError(''); } });
    return () => { ++epoch.current; mounted.current = false; unsubscribe(); };
  }, [enabled]);
  const configure = useCallback(async (profile: AudioGenerationProfile) => {
    if (!enabled) { throw new Error('Audio profiles are unavailable in this picker.'); }
    const request = ++epoch.current;
    const next = await window.electronAPI.audioGeneration.configure(profile);
    if (mounted.current && epoch.current === request) { setState(next); setError(''); }
    return next.profiles[profile.kind];
  }, [enabled]);
  const perform = useCallback(async (operation: () => Promise<AudioGenerationState>) => {
    const request = ++epoch.current;
    const next = await operation();
    if (mounted.current && epoch.current === request) { setState(next); setError(''); }
    return next;
  }, []);
  return { state: enabled ? state : null, error: enabled ? error : '', configure, perform };
}

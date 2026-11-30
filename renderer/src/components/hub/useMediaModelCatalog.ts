import { useCallback, useEffect, useRef, useState } from 'react';
import type { GeneratorBinding } from '../../../../src/api/generators';
import type { UniverseGeneratorView } from '../../../../src/api/universes';

export function useMediaModelCatalog(enabled: boolean) {
  const [generators, setGenerators] = useState<UniverseGeneratorView[]>([]);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const version = useRef(0);
  const available = useRef(enabled);
  available.current = enabled;
  useEffect(() => {
    mounted.current = true;
    const request = ++version.current;
    const current = () => mounted.current && available.current && version.current === request;
    const api = typeof window === 'undefined' ? undefined : window.electronAPI?.universes;
    if (enabled && api?.generators) void api.generators().then((next) => {
      if (current()) { setGenerators(next); setError(''); }
    }).catch((cause) => { if (current()) setError(cause instanceof Error ? cause.message : 'Could not read generation profiles.'); });
    return () => { ++version.current; mounted.current = false; };
  }, [enabled]);
  const save = useCallback(async (id: string, binding: GeneratorBinding) => {
    if (!available.current) throw new Error('Generation profiles are unavailable in this picker.');
    const request = ++version.current;
    const next = await window.electronAPI.universes.bindGenerator(id, binding);
    if (mounted.current && available.current && version.current === request) { setGenerators(next); setError(''); }
  }, []);
  return { generators: enabled ? generators : [], error: enabled ? error : '', save };
}

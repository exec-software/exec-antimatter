import { useCallback, useEffect, useRef, useState } from 'react';
import { entryKey, type CatalogEntry, type CatalogRecord } from './modelCatalog';

/** One cache shared by navigation and editor; mutations refresh both together. */
export function useModelCatalog() {
  const [records, setRecords] = useState<Record<string, CatalogRecord>>({});
  const versions = useRef(new Map<string, number>());
  const pending = useRef(new Set<string>());
  const known = useRef(new Map<string, CatalogEntry>());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async (entry: CatalogEntry, refresh = false) => {
    const key = entryKey(entry);
    known.current.set(key, entry);
    if (!refresh && pending.current.has(key)) return;
    const version = (versions.current.get(key) ?? 0) + 1;
    versions.current.set(key, version); pending.current.add(key);
    setRecords((current) => current[key]?.state === 'ready' ? current : { ...current, [key]: { state: 'loading' } });
    const current = () => mounted.current && versions.current.get(key) === version;
    try {
      const api = window.electronAPI;
      if (!api?.modelWorkloads?.list) throw new Error('Restart Antimatter to load model profile controls.');
      let runtimeError = '';
      const [workloads, runtime] = await Promise.all([
        api.modelWorkloads.list(entry.source.id, entry.model.id),
        api.modelRuntimeProfiles?.state(entry.source.id, entry.model.id).catch((cause) => { runtimeError = String(cause); return null; }) ?? Promise.resolve(null),
      ]);
      if (current()) setRecords((all) => ({ ...all, [key]: { state: 'ready', value: { workloads, runtime, runtimeError } } }));
    } catch (cause) {
      if (current()) setRecords((all) => ({ ...all, [key]: { state: 'error', error: cause instanceof Error ? cause.message : String(cause) } }));
    } finally { if (versions.current.get(key) === version) pending.current.delete(key); }
  }, []);
  useEffect(() => {
    const api = typeof window === 'undefined' ? undefined : window.electronAPI?.modelRuntimeProfiles;
    return api?.onChanged?.(({ sourceId, modelId }) => {
      const entry = known.current.get(`${sourceId}:${modelId}`);
      if (entry) void load(entry, true);
    });
  }, [load]);
  return { records, load };
}

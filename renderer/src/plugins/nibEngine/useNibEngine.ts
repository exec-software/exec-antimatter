import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EngineWorkspace, PipelineRun, PipelineState, TargetState,
} from '../../../../src/api/engineWorkspace';

/**
 * The panel's whole conversation with the main process.
 *
 * Two things here are deliberate. The pipeline subscription lives for the panel's whole life
 * rather than only while it is visible, because a build started before you switched away is the
 * one you most want to find finished when you come back. And `refresh` is explicit: staleness
 * walks source trees, so it is recomputed when something changed or when asked, never on render.
 */

interface WorkspacePayload {
  workspace: EngineWorkspace | null;
  error: string | null;
  searched: string;
  /** The folder that is open, which may sit below the manifest's directory. */
  openedAt: string;
  levelsUp: number;
  /** The target whose directory contains the open folder, when one does. */
  suggestedTargetId: string | null;
  states: TargetState[];
}

interface Bridge {
  workspace(refresh?: boolean): Promise<WorkspacePayload>;
  target(targetId: string, refresh?: boolean): Promise<TargetState>;
  select(targetId: string | null): Promise<boolean>;
  versionGate(targetId: string): Promise<TargetState['version']>;
  build(request: {
    targetId: string; stageId: string; includePrerequisites?: boolean; options?: Record<string, number>;
  }): Promise<string[]>;
  launch(request: { targetId: string; launchId: string; arguments?: string[] }): Promise<string>;
  cancel(): Promise<boolean>;
  state(): Promise<PipelineState>;
  run(runId: string): Promise<PipelineRun | null>;
  openDiagnostic(file: string, line: number | null): Promise<{ opened: string; path: string }>;
  onPipeline(callback: (state: PipelineState) => void): () => void;
  onWorkspaceChanged(callback: (payload: unknown) => void): () => void;
}

const bridge = (): Bridge | null =>
  (window as unknown as { antimatter?: { nibEngine?: Bridge } }).antimatter?.nibEngine ?? null;

const EMPTY: PipelineState = { active: null, recent: [], blocked: null };

export function useNibEngine() {
  const api = useMemo(bridge, []);
  const [payload, setPayload] = useState<WorkspacePayload | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<PipelineState>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; }, []);

  const loadWorkspace = useCallback(async (refresh = false) => {
    if (!api) { setError('The Nib Engine bridge is unavailable in this window.'); return; }
    try {
      const next = await api.workspace(refresh);
      if (!mounted.current) return;
      setPayload(next);
      setError(null);
      /*
       * Keep the chosen target across a refresh. Failing that, prefer the target the open folder
       * is actually inside — opening `exec-nibz/heroos` should select Heroos, not whichever
       * target the manifest lists first — and fall back to the first only when the open folder is
       * not inside any of them.
       */
      setTargetId((current) => {
        const ids = next.workspace?.targets.map((target) => target.id) ?? [];
        if (current && ids.includes(current)) return current;
        if (next.suggestedTargetId && ids.includes(next.suggestedTargetId)) return next.suggestedTargetId;
        return ids[0] ?? null;
      });
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'The workspace could not be read.');
    }
  }, [api]);

  useEffect(() => { void loadWorkspace(false); }, [loadWorkspace]);

  useEffect(() => {
    if (!api) return undefined;
    void api.state().then((state) => { if (mounted.current) setPipeline(state); }).catch(() => {});
    return api.onPipeline((state) => { if (mounted.current) setPipeline(state); });
  }, [api]);

  // Tell the main process which target is selected, so other code can see it.
  useEffect(() => { if (api && targetId) void api.select(targetId).catch(() => {}); }, [api, targetId]);

  const workspace = payload?.workspace ?? null;
  const target = useMemo(
    () => workspace?.targets.find((entry) => entry.id === targetId) ?? null,
    [workspace, targetId],
  );
  const state = useMemo(
    () => payload?.states.find((entry) => entry?.targetId === targetId) ?? null,
    [payload, targetId],
  );

  /**
   * Run an action and keep the failure, rather than letting a rejected promise vanish.
   *
   * Every refusal in the main process is written to be shown to a person — "one at a time:
   * these builds share the machine's cores" — so dropping it would throw away the explanation.
   */
  const act = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'That action failed.');
      return null;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  const build = useCallback(async (stageId: string, options: Record<string, number>, includePrerequisites: boolean) => {
    if (!api || !targetId) return;
    await act(() => api.build({ targetId, stageId, includePrerequisites, options }));
    await loadWorkspace(true);
  }, [api, targetId, act, loadWorkspace]);

  const launch = useCallback(async (launchId: string, args: string[]) => {
    if (!api || !targetId) return;
    await act(() => api.launch({ targetId, launchId, arguments: args }));
  }, [api, targetId, act]);

  const checkVersion = useCallback(async () => {
    if (!api || !targetId) return;
    const version = await act(() => api.versionGate(targetId));
    if (version && mounted.current) {
      setPayload((current) => (current ? {
        ...current,
        states: current.states.map((entry) => (entry?.targetId === targetId ? { ...entry, version } : entry)),
      } : current));
    }
  }, [api, targetId, act]);

  const cancel = useCallback(() => { void api?.cancel().catch(() => {}); }, [api]);

  const openDiagnostic = useCallback((file: string, line: number | null) => {
    void act(() => api!.openDiagnostic(file, line));
  }, [api, act]);

  return {
    available: api !== null,
    workspace,
    manifestError: payload?.error ?? null,
    searched: payload?.searched ?? '',
    openedAt: payload?.openedAt ?? '',
    levelsUp: payload?.levelsUp ?? 0,
    suggestedTargetId: payload?.suggestedTargetId ?? null,
    targets: workspace?.targets ?? [],
    targetId,
    target,
    state,
    pipeline,
    busy,
    error,
    setTargetId,
    refresh: () => { void loadWorkspace(true); },
    build,
    launch,
    cancel,
    checkVersion,
    openDiagnostic,
    dismissError: () => setError(null),
  };
}

export type NibEngine = ReturnType<typeof useNibEngine>;

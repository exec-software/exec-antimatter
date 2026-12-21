import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModelGenerationState } from '../../../../src/api/modelGeneration';
import type { InstallProgress, StackPlan, StackReport } from '../../../../src/api/modelStack';
import { idleProgress } from '../../../../src/api/modelStack';
import type { ModelDocumentSummary, ModelDocumentView, ModelEdit } from '../../../../src/api/modelStudio';

/**
 * The panel's state, and the one place that talks to main.
 *
 * Two things here are load-bearing. First, every edit goes out with the revision the renderer
 * last read, and main refuses a stale one — so a tool call that lands mid-drag makes the next
 * edit fail loudly and reload rather than silently writing an old copy of the document back over
 * Atoma's work. Second, `onChanged` is subscribed for the life of the panel: a turn that adds a
 * mesh has to appear in the viewport without the person doing anything, because otherwise they
 * are looking at a document that no longer exists.
 */

interface ModelStudioApi {
  list(): Promise<ModelDocumentSummary[]>;
  create(options: unknown): Promise<ModelDocumentView>;
  read(id: string): Promise<ModelDocumentView>;
  edit(id: string, revision: number, edits: unknown): Promise<ModelDocumentView>;
  undo(id: string, revision: number): Promise<ModelDocumentView>;
  redo(id: string, revision: number): Promise<ModelDocumentView>;
  remove(id: string): Promise<ModelDocumentSummary[]>;
  importMesh(id: string, revision: number, stats: unknown): Promise<ModelDocumentView | null>;
  importTexture(id: string, revision: number, slot: string, size: unknown): Promise<ModelDocumentView | null>;
  readAsset(id: string, assetId: string): Promise<{ bytes: Uint8Array; extension: string }>;
  exportProject(id: string): Promise<boolean>;
  importProject(): Promise<ModelDocumentView | null>;
  exportMesh(id: string, meshId: string): Promise<boolean>;
  stackReport(refresh?: boolean): Promise<StackReport>;
  stackPlan(includeTextures?: boolean): Promise<StackPlan>;
  stackProgress(): Promise<InstallProgress>;
  stackInstall(includeTextures?: boolean): Promise<InstallProgress>;
  stackCancel(): Promise<InstallProgress>;
  stackRemove(): Promise<StackReport>;
  generationState(): Promise<ModelGenerationState>;
  configureGeneration(profile: unknown): Promise<ModelGenerationState>;
  generate(request: unknown): Promise<ModelGenerationState>;
  cancelGeneration(id: string): Promise<ModelGenerationState>;
  onChanged(callback: (event: { documentId: string | null }) => void): () => void;
  onStackProgress(callback: (progress: InstallProgress) => void): () => void;
  onGenerationChanged(callback: (state: ModelGenerationState) => void): () => void;
}

const api = (): ModelStudioApi => {
  const bridge = (window as unknown as { electronAPI?: { modelStudio?: ModelStudioApi } }).electronAPI?.modelStudio;
  if (!bridge) throw new Error('3D Studio is unavailable in this window.');
  return bridge;
};

/** Main validates ownership, size and the content hash before returning these bytes.
 * File-based renderers cannot fetch the movie player's custom URL scheme via Three.
 * Callers own the returned blob URL and must revoke it once their loader is done.
 */
export async function modelAssetUrl(documentId: string, assetId: string): Promise<string> {
  const { bytes, extension } = await api().readAsset(documentId, assetId);
  const type = extension === 'png' ? 'image/png' : extension === 'jpg' ? 'image/jpeg' : 'application/octet-stream';
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
}

export interface ModelStudioState {
  documents: ModelDocumentSummary[];
  view: ModelDocumentView | null;
  stack: StackReport | null;
  plan: StackPlan | null;
  install: InstallProgress;
  generation: ModelGenerationState | null;
  busy: boolean;
  error: string | null;
}

export function useModelStudio(active: boolean) {
  const [documents, setDocuments] = useState<ModelDocumentSummary[]>([]);
  const [view, setView] = useState<ModelDocumentView | null>(null);
  const [stack, setStack] = useState<StackReport | null>(null);
  const [plan, setPlan] = useState<StackPlan | null>(null);
  const [install, setInstall] = useState<InstallProgress>(idleProgress());
  const [generation, setGeneration] = useState<ModelGenerationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openId = useRef<string | null>(null);

  const fail = useCallback((problem: unknown) => {
    setError(problem instanceof Error ? problem.message : String(problem));
  }, []);

  const refreshDocuments = useCallback(async () => {
    try { setDocuments(await api().list()); }
    catch (problem) { fail(problem); }
  }, [fail]);

  const open = useCallback(async (id: string | null) => {
    openId.current = id;
    if (!id) { setView(null); return; }
    try { setView(await api().read(id)); setError(null); }
    catch (problem) { fail(problem); setView(null); }
  }, [fail]);

  const reload = useCallback(async () => {
    if (openId.current) await open(openId.current);
  }, [open]);

  const refreshStack = useCallback(async (refresh = false) => {
    try {
      const [report, next] = await Promise.all([api().stackReport(refresh), api().stackPlan(true)]);
      setStack(report);
      setPlan(next);
    } catch (problem) { fail(problem); }
  }, [fail]);

  // ---------------------------------------------------------------- first load and subscriptions

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    void (async () => {
      await refreshDocuments();
      await refreshStack(false);
      try {
        const [progress, state] = await Promise.all([api().stackProgress(), api().generationState()]);
        if (cancelled) return;
        setInstall(progress);
        setGeneration(state);
      } catch (problem) { if (!cancelled) fail(problem); }
    })();
    return () => { cancelled = true; };
  }, [active, refreshDocuments, refreshStack, fail]);

  useEffect(() => {
    // Subscribed whether or not the panel is on screen. The drop console keeps a hidden panel
    // mounted, and a document that changed while it was hidden must not be stale when it returns.
    let detachers: (() => void)[] = [];
    try {
      detachers = [
        api().onChanged(({ documentId }) => {
          if (documentId === null) { void refreshDocuments(); void open(null); return; }
          if (documentId === openId.current) void open(documentId);
          void refreshDocuments();
        }),
        api().onStackProgress((progress) => {
          setInstall(progress);
          // A finished install changes what the panel may do, so the report is re-read rather
          // than inferred from the progress phase.
          if (progress.phase === 'done' || progress.phase === 'failed') void refreshStack(true);
        }),
        api().onGenerationChanged((state) => setGeneration(state)),
      ];
    } catch (problem) { fail(problem); }
    return () => { for (const detach of detachers) detach(); };
  }, [open, refreshDocuments, refreshStack, fail]);

  // ---------------------------------------------------------------- actions

  const guard = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try { return await work(); }
    catch (problem) {
      fail(problem);
      // A refused edit is usually a stale revision, which means the document moved under us.
      // Re-reading is the correct recovery and the only one that leaves the panel usable.
      await reload();
      return null;
    } finally { setBusy(false); }
  }, [fail, reload]);

  const edit = useCallback(async (edits: ModelEdit[]) => {
    const current = view;
    if (!current) return null;
    return guard(async () => {
      const next = await api().edit(current.document.id, current.document.revision, edits);
      setView(next);
      return next;
    });
  }, [view, guard]);

  const history = useCallback(async (direction: 'undo' | 'redo') => {
    const current = view;
    if (!current) return null;
    return guard(async () => {
      const next = await api()[direction](current.document.id, current.document.revision);
      setView(next);
      return next;
    });
  }, [view, guard]);

  const create = useCallback(async (title?: string) => guard(async () => {
    const next = await api().create({ title: title || 'Untitled model' });
    setView(next);
    openId.current = next.document.id;
    await refreshDocuments();
    return next;
  }), [guard, refreshDocuments]);

  const remove = useCallback(async (id: string) => guard(async () => {
    const list = await api().remove(id);
    setDocuments(list);
    if (openId.current === id) { openId.current = null; setView(null); }
    return list;
  }), [guard]);

  const importMesh = useCallback(async (stats: unknown) => {
    const current = view;
    if (!current) return null;
    return guard(async () => {
      const next = await api().importMesh(current.document.id, current.document.revision, stats);
      if (next) setView(next);
      return next;
    });
  }, [view, guard]);

  const importTexture = useCallback(async (slot: string, size: { width: number; height: number }) => {
    const current = view;
    if (!current) return null;
    return guard(async () => {
      const next = await api().importTexture(current.document.id, current.document.revision, slot, size);
      if (next) setView(next);
      return next;
    });
  }, [view, guard]);

  const importProject = useCallback(async () => guard(async () => {
    const next = await api().importProject();
    if (next) { setView(next); openId.current = next.document.id; await refreshDocuments(); }
    return next;
  }), [guard, refreshDocuments]);

  const generate = useCallback(async (request: Record<string, unknown>) => {
    const current = view;
    if (!current) return null;
    return guard(async () => {
      const state = await api().generate({ ...request, documentId: current.document.id });
      setGeneration(state);
      return state;
    });
  }, [view, guard]);

  const stackActions = useMemo(() => ({
    install: async (includeTextures: boolean) => { setInstall(await api().stackInstall(includeTextures)); },
    cancel: () => { void api().stackCancel().then(setInstall).catch(fail); },
    refresh: () => { void refreshStack(true); },
    remove: () => {
      void api().stackRemove().then((report) => { setStack(report); void refreshStack(true); }).catch(fail);
    },
  }), [refreshStack, fail]);

  // An ORM sheet can serve several channels. Reuse one URL per image. A view
  // change or a drag keeps the same key, so it never fetches these bytes again.
  const documentId = view?.document.id;
  const textureKey = [...new Set(view?.document.textures.map((item) => item.assetId))].sort().join('|');
  const [images, setImages] = useState(new Map<string, string>());
  useEffect(() => {
    const urls = new Map<string, string>();
    let stopped = false;
    void (async () => {
      if (documentId && textureKey) {
        for (const assetId of textureKey.split('|')) {
          try {
            const url = await modelAssetUrl(documentId, assetId);
            if (stopped) { URL.revokeObjectURL(url); return; }
            urls.set(assetId, url);
          } catch (error) {
            if (stopped) return;
            fail(error);
          }
        }
      }
      if (!stopped) setImages(urls);
    })();
    return () => {
      stopped = true;
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [documentId, textureKey, fail]);
  const resolveAsset = useCallback((assetId: string): string | null => images.get(assetId) ?? null, [images]);

  return {
    documents, view, stack, plan, install, generation, busy, error,
    open, reload, create, remove, edit, history,
    importMesh, importTexture, importProject,
    exportProject: (id: string) => api().exportProject(id).catch(fail),
    exportMesh: (id: string, meshId: string) => api().exportMesh(id, meshId).catch(fail),
    generate,
    cancelGeneration: (id: string) => { void api().cancelGeneration(id).then(setGeneration).catch(fail); },
    configureGeneration: (profile: unknown) => { void api().configureGeneration(profile).then(setGeneration).catch(fail); },
    stackActions,
    clearError: () => setError(null),
    resolveAsset,
  };
}

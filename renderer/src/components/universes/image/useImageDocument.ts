import { useCallback, useEffect, useRef, useState } from 'react';
import type { ImageDocumentSummary, ImageDocumentView, ImageEdit } from '../../../../../src/api/imageEditor';

/** Revisions prevent delayed reads or an agent edit from replacing a newer canvas. */
export function useImageDocument(documentId: string | null, onDocumentChange: (id: string | null) => void) {
  const [view, setView] = useState<ImageDocumentView | null>(null);
  const viewRef = useRef<ImageDocumentView | null>(null);
  const idRef = useRef(documentId);
  idRef.current = documentId;
  const [documents, setDocuments] = useState<ImageDocumentSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const listEpoch = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const refreshList = useCallback(async () => {
    const epoch = ++listEpoch.current;
    const items = await window.electronAPI.imageEditor.list();
    if (alive.current && epoch === listEpoch.current) { setDocuments(items); }
  }, []);
  const acceptView = useCallback((next: ImageDocumentView) => {
    if (!alive.current || next.document.id !== idRef.current) { return; }
    const current = viewRef.current;
    if (current?.document.id === next.document.id && current.document.revision > next.document.revision) { return; }
    viewRef.current = next; setView(next);
  }, []);
  const openView = useCallback((next: ImageDocumentView) => {
    idRef.current = next.document.id;
    viewRef.current = next; setView(next); setError('');
    onDocumentChange(next.document.id);
    void refreshList().catch(() => {});
  }, [onDocumentChange, refreshList]);
  useEffect(() => {
    let stale = false;
    if (viewRef.current?.document.id !== documentId) { viewRef.current = null; setView(null); }
    setError('');
    setLoading(!!documentId);
    if (documentId) {
      void window.electronAPI.imageEditor.read(documentId).then((next) => { if (!stale) { acceptView(next); } })
        .catch((cause: unknown) => { if (!stale) { setError(cause instanceof Error ? cause.message : 'Could not open this image.'); } })
        .finally(() => { if (!stale) { setLoading(false); } });
    }
    return () => { stale = true; };
  }, [documentId, acceptView]);
  useEffect(() => {
    void refreshList().catch((cause: unknown) => setError(String(cause)));
    return window.electronAPI.imageEditor.onChanged((event) => {
      void refreshList().catch(() => {});
      const id = idRef.current;
      if (id && (event.documentId === null || event.documentId === id)) {
        void window.electronAPI.imageEditor.read(id).then(acceptView).catch((cause: unknown) => {
          if (alive.current && idRef.current === id) { setError(cause instanceof Error ? cause.message : 'Could not refresh this image.'); }
        });
      }
    });
  }, [acceptView, refreshList]);
  const perform = useCallback(async (operation: () => Promise<ImageDocumentView | null | void>) => {
    if (busyRef.current) { return null; }
    busyRef.current = true; setBusy(true); setError('');
    const id = idRef.current;
    try {
      const next = await operation();
      if (next) { acceptView(next); }
      return next ?? null;
    } catch (cause) {
      if (alive.current) { setError(cause instanceof Error ? cause.message : 'The edit could not be saved.'); }
      // A stale revision is rejected by main. Refresh it without replaying edits on a changed layer.
      if (id) { void window.electronAPI.imageEditor.read(id).then(acceptView).catch(() => {}); }
      return null;
    } finally {
      busyRef.current = false;
      if (alive.current) { setBusy(false); }
    }
  }, [acceptView]);
  const edit = useCallback((edits: ImageEdit[], revision?: number) => {
    const current = viewRef.current;
    if (!current) { return Promise.resolve(null); }
    return perform(() => window.electronAPI.imageEditor.edit(current.document.id, revision ?? current.document.revision, edits));
  }, [perform]);
  return { view, viewRef, documents, loading, busy, busyRef, error, setError, acceptView, openView, perform, edit };
}

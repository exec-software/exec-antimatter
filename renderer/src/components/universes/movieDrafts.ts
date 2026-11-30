import { useEffect, useRef, useState } from 'react';
import type { Production } from '../../../../src/api/movie';
import { clearFormDraft, readFormDraft, writeFormDraft } from '../../lib/formDrafts';

const fields = new Map<string, () => Promise<boolean>>();

/** A render must wait for every visible production field, including the separate Look panel. */
export async function flushMovieFields(productionId: string): Promise<boolean> {
  const prefix = `movie:${productionId}:`;
  const results = await Promise.all([...fields].filter(([key]) => key.startsWith(prefix)).map(([, flush]) => flush()));
  return results.every(Boolean);
}

/** Drafts survive panel changes and failed saves; only an acknowledged value is cleared. */
export function useBufferedMovieField(
  productionId: string,
  fieldId: string,
  value: string,
  commit: (next: string) => Promise<Production | null>
) {
  const key = `movie:${productionId}:${fieldId}`;
  const [draft, setDraft] = useState(() => readFormDraft(key, (entry): entry is string => typeof entry === 'string') ?? value);
  const draftRef = useRef(draft);
  const dirty = useRef(draft !== value);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Promise<boolean> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!dirty.current) { draftRef.current = value; setDraft(value); }
  }, [value]);

  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  flushRef.current = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current) {
      if (!await pending.current) return false;
      return flushRef.current();
    }
    if (!dirty.current) return true;
    const next = draftRef.current;
    const operation = (async () => {
      try {
        const saved = await commitRef.current(next);
        if (!saved) throw new Error('Could not save this field. Your draft is preserved.');
        if (draftRef.current === next) {
          dirty.current = false;
          clearFormDraft(key, next);
        }
        setError('');
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not save this field. Your draft is preserved.');
        return false;
      }
    })();
    pending.current = operation;
    let saved: boolean;
    try { saved = await operation; }
    finally { if (pending.current === operation) pending.current = null; }
    return saved && dirty.current ? flushRef.current() : saved;
  };

  useEffect(() => {
    const flush = () => flushRef.current();
    fields.set(key, flush);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      // Keep failed detached drafts registered so the next render cannot silently omit them.
      void flush().then((saved) => { if (saved && fields.get(key) === flush) fields.delete(key); });
    };
  }, [key]);

  return {
    value: draft,
    error,
    onChange: (next: string) => {
      dirty.current = true;
      draftRef.current = next;
      setDraft(next);
      writeFormDraft(key, next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { void flushRef.current(); }, 400);
    },
    onBlur: () => { void flushRef.current(); },
  };
}

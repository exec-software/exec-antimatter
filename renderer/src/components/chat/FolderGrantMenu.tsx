import { useEffect, useRef, useState } from 'react';
import { FolderPlus, Globe, Plus, ShieldOff, X } from 'lucide-react';

/**
 * The folders tools may touch besides the project, and the switch that suspends the boundary.
 *
 * Sits beside the permissions pill because it answers a neighbouring question. That one is *how
 * freely* tools may act; this one is *where*. Full access has never meant "anywhere" — it means
 * the project — so a request to write to Downloads fails under Full access exactly as it does
 * under Ask first, and no amount of changing the mode helps. This is the control that does.
 *
 * Grants last until Antimatter closes, and nothing here writes them: every action asks the main
 * process, which owns the file the tool servers read.
 */
export interface ToolGrantRoot {
  path: string;
  grantedAt: number;
  reason?: string;
}
export interface ToolGrantsState {
  roots: ToolGrantRoot[];
  unbounded: boolean;
}

const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function FolderGrantMenu() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ToolGrantsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const api = typeof window === 'undefined' ? undefined : window.electronAPI?.toolGrants;

  useEffect(() => {
    if (!api) return;
    let live = true;
    void api.state().then((next) => { if (live) setState(next as ToolGrantsState); }).catch(() => {});
    // Grants change from two places — this menu and an approved request from the model — so the
    // pill has to follow the store rather than only its own clicks.
    const stop = api.onChanged?.((next) => setState(next as ToolGrantsState));
    return () => { live = false; stop?.(); };
  }, [api]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  if (!api) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      const next = await action();
      if (next) setState(next as ToolGrantsState);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const roots = state?.roots ?? [];
  const unbounded = state?.unbounded === true;
  const count = roots.length;
  // The pill stays quiet at rest and only speaks up once something is actually allowed, so it
  // does not read as a warning on a session where the boundary is untouched.
  const label = unbounded ? 'No boundary' : count === 0 ? 'Folders' : count === 1 ? folderName(roots[0].path) : `${count} folders`;

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Folders tools may use outside the project"
        title={
          unbounded
            ? 'The folder boundary is suspended for this session. Tools may use any path.'
            : count === 0
              ? 'Tools work inside the project only. Allow another folder for this session.'
              : `Also allowed this session:\n${roots.map((root) => root.path).join('\n')}`
        }
        className={`flex h-8 min-w-0 max-w-[180px] items-center gap-1.5 rounded-lg px-2 text-xs transition hover:bg-surface-2 hover:text-ink ${
          open ? 'bg-surface-2 text-ink' : unbounded || count > 0 ? 'text-ink' : 'text-ink-2'
        }`}
      >
        {unbounded
          ? <ShieldOff size={15} className="shrink-0 text-danger" />
          : <FolderPlus size={15} className={`shrink-0 ${count > 0 ? 'text-primary' : 'text-ink-3'}`} />}
        <span className="truncate [@container_composer-thinking-tools_(max-width:400px)]:sr-only">{label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Folders outside the project"
          className="absolute bottom-full left-0 z-20 mb-2 w-80 rounded-xl border border-line bg-surface-2 p-3 shadow-xl shadow-black/40"
        >
          <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-3">Allowed this session</p>
          <p className="mb-2 text-[11px] leading-snug text-ink-3">
            Tools work inside the project. Add a folder to let them use it too — this chat and any agent it delegates to.
          </p>

          {roots.length > 0 && (
            <ul className="mb-2 space-y-1">
              {roots.map((root) => (
                <li key={root.path} className="flex items-center gap-2 rounded-lg border border-line bg-surface-3 px-2.5 py-1.5">
                  <FolderPlus size={13} className="shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate text-xs text-ink" title={root.reason ? `${root.path}\n${root.reason}` : root.path}>
                    {root.path}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => api.revoke(root.path))}
                    aria-label={`Stop allowing ${root.path}`}
                    className="shrink-0 rounded p-0.5 text-ink-3 transition hover:bg-surface-2 hover:text-danger"
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => api.choose())}
            className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface-3 px-2.5 py-2 text-left text-xs text-ink transition hover:border-primary/60 disabled:opacity-60"
          >
            <Plus size={14} className="shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate">Allow a folder…</span>
          </button>

          <div className="mt-3 border-t border-line pt-2.5">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                checked={unbounded}
                disabled={busy}
                onChange={(event) => void run(() => api.setUnbounded(event.target.checked))}
                className="mt-0.5 shrink-0 accent-danger"
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs text-ink">
                  <Globe size={13} className="shrink-0 text-danger" />
                  Ignore the boundary entirely
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-ink-3">
                  Every tool, every agent, any path on this machine, until you turn it off or Antimatter closes.
                </span>
              </span>
            </label>
          </div>

          {(roots.length > 0 || unbounded) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.revokeAll())}
              className="mt-2 w-full rounded-lg px-2.5 py-1.5 text-[11px] text-ink-3 transition hover:bg-surface-3 hover:text-ink"
            >
              Back to the project only
            </button>
          )}

          {error && <p role="alert" className="mt-2 text-[11px] text-danger">{error}</p>}
        </div>
      )}
    </div>
  );
}

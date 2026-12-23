/**
 * The overview: every saved arrangement of the one page.
 *
 * Borrowed from the Linux desktops' activities overview, for the reason that gesture works: you
 * recognise an arrangement by its shape long before you remember what you called it. So each one
 * is drawn, not listed. The drawing is a schematic rather than a live miniature -- rendering a
 * dozen real surfaces to make a dozen thumbnails would cost more than the whole interface, and a
 * schematic is actually better at the job, because what you are recognising is the arrangement.
 *
 * Opening one loads it into the root page. There is still only ever one surface.
 */
import { useMemo, useState } from 'react';
import { type Cell, isField, isMount, isSplit, isTile } from '../core/lattice';
import { useLatticeStore } from './lattice-state';
import { Pin } from './Pin';

/** One leaf: a card, as a thin rectangle. */
function Leaf({ style }: { style?: React.CSSProperties }) {
  return (
    <div
      className="absolute"
      style={{
        border: '1px solid rgb(var(--lam-line) / 0.55)',
        background: 'rgb(var(--lam-line) / 0.1)',
        ...style,
      }}
    />
  );
}

function Schematic({ cell }: { cell: Cell }) {
  if (isSplit(cell)) {
    return (
      <div className={`flex h-full w-full ${cell.direction === 'row' ? 'flex-row' : 'flex-col'}`} style={{ gap: 2 }}>
        {cell.children.map((child) => (
          <div key={child.cell.id} className="relative" style={{ flex: `${child.fraction} 1 0%` }}>
            <Schematic cell={child.cell} />
          </div>
        ))}
      </div>
    );
  }

  if (isField(cell)) {
    return (
      <div className="relative h-full w-full">
        {cell.placements.map((placement) => (
          <Leaf
            key={placement.molecule.id}
            style={{
              left: `${placement.x * 100}%`, top: `${placement.y * 100}%`,
              width: `${placement.width * 100}%`, height: `${placement.height * 100}%`,
            }}
          />
        ))}
      </div>
    );
  }

  if (isTile(cell)) {
    const columns = cell.arrangement === 'columns'
      ? cell.contents.length
      : Math.ceil(Math.sqrt(Math.max(cell.contents.length, 1)));
    return (
      <div
        className="grid h-full w-full"
        style={{ gridTemplateColumns: `repeat(${Math.max(columns, 1)}, minmax(0, 1fr))`, gap: 2 }}
      >
        {cell.contents.map((molecule) => (
          <div key={molecule.id} className="relative">
            <Leaf style={{ inset: 0 }} />
          </div>
        ))}
      </div>
    );
  }

  // A mount: one card filling it, or an empty region.
  return <div className="relative h-full w-full">{isMount(cell) && cell.molecule && <Leaf style={{ inset: 0 }} />}</div>;
}

const ago = (at: number): string => {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
};

export function Views({ open, onClose, home = 'overlay' }: {
  open: boolean;
  onClose(): void;
  /**
   * As an overlay this is the album you flick through and leave. As a card it is a shelf: the
   * arrangements you keep, in view, one click from any of them. Switching does not dismiss it,
   * which is the point -- comparing two arrangements means going back and forth.
   */
  home?: 'overlay' | 'card';
}) {
  const { views, activeId, open: openView, saveAs, rename, remove, search } = useLatticeStore();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const found = useMemo(() => (query ? search(query) : views), [query, search, views]);

  const overlay = home === 'overlay';
  if (overlay && !open) return null;

  return (
    <div
      /*
        Inlaid in the desktop, not laid over the window. `fixed inset-0` covered the top bar and
        then drew its own header row against it, so the two collided -- and the bar is the one
        part of the surface that is always meant to be available (LAM-0005). Settings learned
        this first; this is the same lesson, applied where it was missed.
      */
      className={overlay
        ? 'absolute inset-0 z-[80] flex flex-col overflow-auto'
        : 'flex h-full min-h-0 w-full flex-col overflow-auto'}
      style={overlay
        ? { background: 'rgb(var(--lam-field) / 0.93)', backdropFilter: 'blur(3px)' }
        : undefined}
      onMouseDown={overlay ? onClose : undefined}
    >
      <div className="flex items-center gap-3 px-4 py-3" onMouseDown={(event) => event.stopPropagation()}>
        <span className="text-[10px] uppercase lam-dim" style={{ letterSpacing: '0.18em' }}>Arrangements</span>
        <input
          autoFocus={overlay}
          value={query}
          placeholder="search"
          className="ml-2 w-[260px] bg-transparent pb-1 text-[12px] outline-none lam-ink"
          style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.4)' }}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (overlay && event.key === 'Escape') onClose(); }}
        />
        <button
          type="button"
          className="ml-auto shrink-0 text-[11px] lam-accent"
          onClick={() => saveAs(`Arrangement ${views.length + 1}`)}
        >
          save this one
        </button>
        {overlay && <Pin atom="lambda.views" what="Arrangements" />}
        {/* A card closes by its own frame. A second close that did nothing would be worse than none. */}
        {overlay && (
          <button type="button" className="text-[11px] lam-dim hover:text-[rgb(var(--lam-accent))]" onClick={onClose}>
            close
          </button>
        )}
      </div>

      <div
        className="grid min-h-0 flex-1 content-start gap-5 overflow-auto px-4 pb-6"
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {found.length === 0 && (
          <p className="text-[11px] lam-dim">Nothing matches &ldquo;{query}&rdquo;.</p>
        )}
        {found.map((view) => (
          <section key={view.id} className="group">
            <button
              type="button"
              className="block w-full"
              style={{
                aspectRatio: '16 / 10',
                border: `1px solid rgb(var(--lam-${view.id === activeId ? 'accent' : 'line'}) / ${view.id === activeId ? 0.9 : 0.35})`,
                background: 'rgb(var(--lam-field))',
              }}
              onClick={() => { openView(view.id); if (overlay) onClose(); }}
              title={`Open ${view.name}`}
            >
              <div className="h-full w-full p-2">
                <Schematic cell={view.lattice.root} />
              </div>
            </button>
            <div className="mt-1.5 flex items-baseline gap-2">
              {editing === view.id
                ? (
                  <input
                    autoFocus
                    defaultValue={view.name}
                    className="min-w-0 flex-1 bg-transparent text-[12px] outline-none lam-ink"
                    style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.5)' }}
                    onBlur={(event) => { rename(view.id, event.target.value); setEditing(null); }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') { rename(view.id, event.currentTarget.value); setEditing(null); }
                      if (event.key === 'Escape') setEditing(null);
                    }}
                  />
                )
                : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left text-[12px] lam-ink"
                    onClick={() => setEditing(view.id)}
                    title="Rename"
                  >
                    {view.name}
                  </button>
                )}
              <span className="shrink-0 text-[10px] lam-dim">{ago(view.updatedAt)}</span>
              {views.length > 1 && (
                <button
                  type="button"
                  className="shrink-0 text-[10px] opacity-0 transition-opacity group-hover:opacity-100 lam-dim hover:text-[rgb(var(--lam-accent))]"
                  onClick={() => remove(view.id)}
                >
                  remove
                </button>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

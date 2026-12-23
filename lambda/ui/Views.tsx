/**
 * The overview: every saved arrangement of the one page.
 *
 * Borrowed from the Linux desktops' activities overview, for the reason that gesture works: you
 * recognise an arrangement by its shape long before you remember what you called it. So each one
 * is drawn rather than listed -- see `Schematic.tsx` for what the drawing is and is not.
 *
 * Under each shape, in the person's own words, what it is for. The shapes answer "which one is
 * it"; a shelf of them a month later also raises "why did I keep this", and nothing on the
 * surface could answer that until now.
 *
 * Opening one loads it into the root page. There is still only ever one surface.
 */
import { useMemo, useState } from 'react';
import { useLatticeStore } from './lattice-state';
import { Pin } from './Pin';
import { Schematic } from './Schematic';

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
  const { views, activeId, open: openView, saveAs, rename, describe, remove, search } = useLatticeStore();
  const [query, setQuery] = useState('');
  // Which field of which arrangement is being typed into: `name:<id>` or `note:<id>`.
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
              {editing === `name:${view.id}`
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
                    onClick={() => setEditing(`name:${view.id}`)}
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
            {/*
              What it is for.

              `View.note` has been in the shape, and in the search index, since the shelf existed,
              and nothing has ever been able to write one -- so arrangements were searchable by a
              description none of them could have. A shelf of shapes called "Arrangement 4" is
              exactly where a sentence earns its space, and the sentence is what you would have
              wanted when you came back to it a month later.

              Absent rather than empty when there is none: a row of grey placeholders under every
              shape would cost more attention than the notes are worth.
            */}
            {editing === `note:${view.id}`
              ? (
                <input
                  autoFocus
                  defaultValue={view.note ?? ''}
                  placeholder="what it is for"
                  className="mt-0.5 w-full bg-transparent text-[10px] outline-none lam-dim"
                  style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.4)' }}
                  onBlur={(event) => { describe(view.id, event.target.value); setEditing(null); }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { describe(view.id, event.currentTarget.value); setEditing(null); }
                    if (event.key === 'Escape') setEditing(null);
                  }}
                />
              )
              : (
                <button
                  type="button"
                  className={`mt-0.5 block w-full truncate text-left text-[10px] lam-dim hover:text-[rgb(var(--lam-accent))] ${
                    view.note ? '' : 'opacity-0 transition-opacity group-hover:opacity-100'}`}
                  onClick={() => setEditing(`note:${view.id}`)}
                  title={view.note ? 'Change what this says' : 'Say what this arrangement is for'}
                >
                  {view.note ?? 'describe'}
                </button>
              )}
          </section>
        ))}
      </div>
    </div>
  );
}

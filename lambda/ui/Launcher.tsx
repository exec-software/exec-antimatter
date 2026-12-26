/**
 * The launcher.
 *
 * Components only -- see LAM-0006.
 *
 * Not an application menu. An application menu answers "what can I launch", and every answer is
 * a thing that takes over a screen. This answers two questions at once, because they are the two
 * people actually have: *what can I run*, and *what can I use*.
 *
 * Drag the package on and you get the arrangement its authors shipped, working, in one gesture.
 * Open a package and you get its pieces, each of which can be placed on its own and wired to
 * anything else installed. Somebody who wants the whole of Antimatter drags Antimatter;
 * somebody who wants only its replies going to a log takes that one block. Neither is the
 * degenerate case of the other.
 *
 * ## Why it looks like a catalogue and not a grid of icons
 *
 * An icon grid can only express "here are the things", which is the one fact nobody needs. What
 * is worth showing is what each piece *does* and what it can be joined to, because that is what
 * decides whether it is the piece you want -- and a sentence does that where a picture cannot.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { type Block, type ShippedView, defaultView, search, packagesRevision, subscribePackages } from '../core/packages';
import { layoutsRevision, myLayouts, removeLayout, saveLayout, subscribeLayouts } from './myLayouts';
import { findMolecule } from '../core/lattice';
import { useLatticeStore } from './lattice-state';
import { Properties } from './Properties';
import { catalogue, subscribeCatalogue } from './registry';
import { searchAtoms } from '../core/atom';
import { CloseIcon } from './icons';
import { Pin } from './Pin';

function Types({ label, types }: { label: string; types?: readonly string[] }) {
  if (!types?.length) return null;
  return (
    <span className="shrink-0 text-[10px] lam-dim">
      {label} {types.join(', ')}
    </span>
  );
}

function BlockRow({ block, onPlace }: { block: Block; onPlace(block: Block): void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onPlace(block)}
        disabled={!block.atom}
        title={block.atom ? 'Put this on the desktop' : 'This piece has no view: it is wired, not placed.'}
        className="flex w-full items-baseline gap-2 px-2 py-1 text-left transition-colors hover:bg-[rgb(var(--lam-ink)/0.05)] disabled:opacity-45"
      >
        <span className="w-[120px] shrink-0 truncate text-[11px]">{block.title}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] lam-dim">{block.does}</span>
        <Types label="takes" types={block.takes} />
        <Types label="gives" types={block.gives} />
      </button>
    </li>
  );
}

/*
  A layout, with what it is for beside it.

  `tags` is the developer saying what their own arrangement is *for* -- editing, debugging, the
  pieces -- which is the thing somebody choosing between two of them actually needs and which
  two product names do not give. See LAM-0011.
*/
function ViewRow({ view, onOpen, onForget }: {
  view: ShippedView;
  onOpen(view: ShippedView): void;
  onForget?(view: ShippedView): void;
}) {
  return (
    <li className="group/row flex items-baseline">
      <button
        type="button"
        onClick={() => onOpen(view)}
        className="flex min-w-0 flex-1 items-baseline gap-2 px-2 py-1 text-left transition-colors hover:bg-[rgb(var(--lam-ink)/0.05)]"
      >
        <span className="w-[120px] shrink-0 truncate text-[11px]">
          {view.title}
          {view.default && <span className="ml-1 text-[9px] uppercase tracking-wider lam-dim">default</span>}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] lam-dim">{view.says}</span>
        {view.tags?.map((tag) => (
          <span
            key={tag}
            className="shrink-0 text-[9px] uppercase tracking-wider"
            style={{ color: 'rgb(var(--lam-ink-dim))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-line) / 0.35)', padding: '0 4px' }}
          >
            {tag}
          </span>
        ))}
      </button>
      {onForget && (
        <button
          type="button"
          title="Forget this layout"
          aria-label="Forget this layout"
          className="shrink-0 px-2 text-[10px] opacity-0 group-hover/row:opacity-100 hover:text-[rgb(var(--lam-accent))]"
          onClick={() => onForget(view)}
        >
          ×
        </button>
      )}
    </li>
  );
}

export function Launcher({ open, onClose, target, focused, home = 'overlay' }: {
  open: boolean;
  onClose(): void;
  /** The selected cell, if there is one: a piece should land where you were looking. */
  target: string | null;
  /**
   * The card you last touched, whose properties this leads with.
   *
   * LAM-0005 says the pane *becomes* that card's properties and goes back to being the catalogue
   * when nothing is focused. Softened here to leading with them, because the two are not
   * exclusive in practice: the commonest reason this is open at all is to put another piece next
   * to the one you are looking at, and a pane that hid the catalogue the moment you touched a
   * card would make that impossible. The ordering carries the same claim -- what you are looking
   * at comes first.
   */
  focused?: string | null;
  /**
   * Which home this is drawing in.
   *
   * As an overlay it covers the surface, takes the caret and closes when you pick something --
   * you came for one piece. As a card it sits beside the desktop and stays, which is what
   * building an arrangement actually looks like: place, look, place again. The catalogue is
   * identical; only the leaving differs.
   */
  home?: 'overlay' | 'card';
}) {
  const { dispatch, adopt, lattice } = useLatticeStore();
  const card = focused ? findMolecule(lattice, focused)?.molecule ?? null : null;
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<string | null>(null);
  /*
    Recomputed when the catalogue changes, not only when the search box does. Without the
    revision this memo ran once, before the shipped packages existed, and never again.
  */
  const packageRevision = useSyncExternalStore(subscribePackages, packagesRevision, packagesRevision);
  const found = useMemo(() => search(query), [query, packageRevision]);
  const specs = useSyncExternalStore(subscribeCatalogue, catalogue, catalogue);
  /* Yours, filed under the package they are of, redrawn when you save or forget one. */
  useSyncExternalStore(subscribeLayouts, layoutsRevision, layoutsRevision);
  /*
    Atoms no package claims.

    Without this the launcher would quietly hide anything registered by a plugin that has not yet
    been described as a package -- which, during the only period when any of this is being
    written, is most of them. A front door that strands things is worse than two doors.
  */
  const unclaimed = useMemo(() => {
    const claimed = new Set(search('').flatMap(({ pack }) => pack.blocks.map((block) => block.atom)));
    return searchAtoms(specs, query).filter((spec) => !claimed.has(spec.id));
    // The revision matters here too: without it a package installed later would still have its
    // pieces listed as loose, because the set of claimed atoms was computed before it arrived.
  }, [specs, query, packageRevision]);

  const overlay = home === 'overlay';
  if (overlay && !open) return null;

  const openView = (view: ShippedView) => {
    /*
      Kept as its own arrangement rather than written over the one you are standing in.

      It used to `replace`, on the reasoning that undo keeps the page you were on and so trying
      somebody's shipped view costs one keystroke to regret. True, and not enough: undo is
      cleared the moment you switch arrangements, so looking at a package's view and then going
      to find your own was all it took to lose yours. Found by doing it to a real one.

      It also reads better as a shelf. "Antimatter, as its authors arranged it" is a thing you
      might want twice.
    */
    adopt(view.title, view.build());
    if (overlay) onClose();
  };

  const place = (block: Block) => {
    if (!block.atom) return;
    const field = target ?? firstField(lattice);
    if (!field) return;
    const stamp = Math.random().toString(36).slice(2, 7);
    dispatch({
      kind: 'place-molecule',
      cell: field,
      molecule: { id: `m-${block.id}-${stamp}`, atoms: [{ id: `a-${block.id}-${stamp}`, atom: block.atom, props: {} }] },
      at: { x: 0.2, y: 0.2, width: 0.3, height: 0.26 },
    });
    if (overlay) onClose();
  };

  return (
    <section
      aria-label="Launcher"
      className={overlay
        ? 'absolute inset-0 z-[80] flex flex-col overflow-auto'
        : 'flex h-full min-h-0 w-full flex-col overflow-auto'}
      style={overlay
        ? { background: 'rgb(var(--lam-field) / 0.93)', backdropFilter: 'blur(3px)' }
        : undefined}
    >
      <header className="flex shrink-0 items-center gap-2 px-3 py-2"
        style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.2)' }}>
        <h2 className="text-[11px] uppercase tracking-wider lam-dim">Installed</h2>
        <input
          autoFocus={overlay}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={overlay
            ? 'search everything installed — a package, a piece, or what it carries'
            : 'search installed'}
          className="ml-2 min-w-0 flex-1 bg-transparent px-2 py-1 text-[11px] outline-none"
          style={{ boxShadow: 'inset 0 0 0 1px rgb(var(--lam-line) / 0.25)' }}
        />
        {overlay && <Pin atom="lambda.launcher" what="the launcher" />}
        {/* A card has a close button of its own, on its frame. Two would be furniture about furniture. */}
        {overlay && (
          <button type="button" onClick={onClose} aria-label="Close launcher"
            className="lam-dim hover:text-[rgb(var(--lam-accent))]"><CloseIcon /></button>
        )}
      </header>

      {/*
        What you are looking at, before what you could add.

        An atom's schema has always been there and nothing could write to it: see
        `Properties.tsx`. This is where it is reachable from, because the pane that answers
        "what about this thing" and the pane that answers "what could be here" are the same pane
        in LAM-0005, and building two would be two places to look for one control.
      */}
      {card && (
        <div className="shrink-0" style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.2)' }}>
          <Properties molecule={card} lattice={lattice} />
        </div>
      )}

      <div className="min-h-0 flex-1 p-3">
        {found.length === 0 && unclaimed.length === 0 && (
          <p className="text-[11px] lam-dim">Nothing installed matches that.</p>
        )}
        {found.map(({ pack, blocks, views }) => {
          const isOpen = opened === pack.id || query.trim().length > 0;
          const main = defaultView(pack);
          const mine = myLayouts(pack.id);
          return (
            <article key={pack.id} className="mb-3" style={{ boxShadow: 'inset 0 0 0 1px rgb(var(--lam-line) / 0.2)' }}>
              <header className="flex items-baseline gap-2 px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => setOpened(isOpen && !query ? null : pack.id)}
                  className="text-[12px] hover:text-[rgb(var(--lam-accent))]"
                >
                  {pack.title}
                </button>
                <span className="text-[10px] lam-dim">{pack.by} · v{pack.version}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] lam-dim">{pack.says}</span>
                {main && (
                  <button
                    type="button"
                    onClick={() => openView(main)}
                    title={`Open ${pack.title} as its authors arranged it`}
                    className="shrink-0 px-2 py-0.5 text-[10px] uppercase tracking-wider"
                    style={{ color: 'rgb(var(--lam-accent))', boxShadow: 'inset 0 0 0 1px rgb(var(--lam-accent) / 0.45)' }}
                  >
                    open
                  </button>
                )}
              </header>

              {isOpen && (
                <div style={{ borderTop: '1px solid rgb(var(--lam-line) / 0.15)' }}>
                  {views.length > 0 && (
                    <>
                      <h3 className="px-2 pt-1.5 text-[9px] uppercase tracking-wider lam-dim">
                        Layouts it ships — the authors&rsquo; opinion about how to hold it
                      </h3>
                      <ul className="pb-1">{views.map((view) => <ViewRow key={view.id} view={view} onOpen={openView} />)}</ul>
                    </>
                  )}
                  {/*
                    Yours, under the same entry.

                    Filed here rather than on the shelf because this is where you will look for
                    it: an arrangement made because none of theirs suited is plainly *about* this
                    package. See LAM-0011.
                  */}
                  <h3 className="flex items-baseline gap-2 px-2 pt-1.5 text-[9px] uppercase tracking-wider lam-dim">
                    <span>Your layouts</span>
                    <button
                      type="button"
                      className="ml-auto normal-case tracking-normal hover:text-[rgb(var(--lam-accent))]"
                      title={`Save the page as it is now, under ${pack.title}`}
                      onClick={() => saveLayout(pack.id, `${pack.title} — mine`, lattice)}
                    >
                      save the page here
                    </button>
                  </h3>
                  {mine.length === 0 ? (
                    <p className="px-2 pb-1 text-[11px] lam-dim">
                      None yet. Arrange the page how you want it and save it here.
                    </p>
                  ) : (
                    <ul className="pb-1">
                      {mine.map((view) => (
                        <ViewRow
                          key={view.id}
                          view={view}
                          onOpen={openView}
                          onForget={(entry) => removeLayout(entry.id)}
                        />
                      ))}
                    </ul>
                  )}
                  {blocks.length > 0 && (
                    <>
                      <h3 className="px-2 pt-1.5 text-[9px] uppercase tracking-wider lam-dim">
                        Pieces — place one on its own, and wire it to anything
                      </h3>
                      <ul className="pb-1.5">{blocks.map((block) => <BlockRow key={block.id} block={block} onPlace={place} />)}</ul>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {unclaimed.length > 0 && (
          <article className="mb-3" style={{ boxShadow: 'inset 0 0 0 1px rgb(var(--lam-line) / 0.2)' }}>
            <header className="flex items-baseline gap-2 px-2 py-1.5">
              <span className="text-[12px]">Loose pieces</span>
              <span className="min-w-0 flex-1 truncate text-[11px] lam-dim">
                Registered by something that has not described itself as a package yet.
              </span>
            </header>
            <ul className="pb-1.5" style={{ borderTop: '1px solid rgb(var(--lam-line) / 0.15)' }}>
              {unclaimed.map((spec) => (
                <BlockRow
                  key={spec.id}
                  block={{
                    id: spec.id.replace(/\./g, '-'),
                    atom: spec.id,
                    title: spec.title,
                    does: spec.description ?? spec.category,
                    gives: spec.ports?.filter((p) => p.direction === 'out').flatMap((p) => p.carries),
                    takes: spec.ports?.filter((p) => p.direction === 'in').flatMap((p) => p.carries),
                  }}
                  onPlace={place}
                />
              ))}
            </ul>
          </article>
        )}
      </div>
    </section>
  );
}

/** Where a loose card can go. */
function firstField(lattice: { root: unknown }): string | null {
  let found: string | null = null;
  const walk = (cell: unknown): void => {
    const node = cell as Record<string, unknown>;
    if (found) return;
    if (node.kind === 'field' && typeof node.id === 'string') { found = node.id; return; }
    if (Array.isArray(node.children)) for (const child of node.children) walk((child as { cell: unknown }).cell);
  };
  walk(lattice.root);
  return found;
}

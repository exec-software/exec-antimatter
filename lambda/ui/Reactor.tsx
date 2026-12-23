/**
 * The Reactor: where atoms come from.
 *
 * Search ranks rather than filters (see `searchAtoms`), because a catalogue that empties as you
 * type teaches you nothing about what it holds. Items are dragged onto the lattice, or placed
 * into the selected cell by keyboard for anyone not using a pointer.
 */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { searchAtoms, type AtomSpec } from '../core/atom';
import { ATOM_MIME } from './Cells';
import { carry } from './ghost';
import { catalogue, subscribeCatalogue } from './registry';
import { useLatticeStore } from './lattice-state';
import { StagePipIcon, StageSplitIcon } from './icons';

interface Props {
  open: boolean;
  onClose(): void;
  /** Where a keyboard placement goes. Null means nothing is selected and placement is refused. */
  target: string | null;
  onPlace(atom: string): void;
}

export function Reactor({ open, onClose, target, onPlace }: Props) {
  const specs = useSyncExternalStore(subscribeCatalogue, catalogue, catalogue);
  const { lattice, dispatch } = useLatticeStore();
  const [query, setQuery] = useState('');

  const groups = useMemo(() => {
    const found = searchAtoms(specs, query);
    const byCategory = new Map<string, AtomSpec[]>();
    for (const spec of found) {
      const bucket = byCategory.get(spec.category);
      if (bucket) bucket.push(spec);
      else byCategory.set(spec.category, [spec]);
    }
    return [...byCategory.entries()];
  }, [specs, query]);

  if (!open) return null;

  return (
    <aside
      className="absolute right-0 top-0 z-50 flex h-full w-[280px] flex-col"
      style={{
        background: 'rgb(var(--lam-field))',
        borderLeft: '1px solid rgb(var(--lam-line) / 0.35)',
      }}
      aria-label="Reactor"
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="text-[10px] uppercase lam-dim" style={{ letterSpacing: '0.16em' }}>Reactor</span>
        <button type="button" className="ml-auto text-[11px] lam-dim hover:text-[rgb(var(--lam-accent))]" onClick={onClose}>
          close
        </button>
      </div>
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="search atoms"
        className="mx-3 mb-2 bg-transparent pb-1 text-[12px] outline-none lam-ink"
        style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.4)' }}
      />
      <div className="min-h-0 flex-1 overflow-auto px-1 pb-3">
        {/*
          Containers for what is already full screen.
          
          These are not atoms and are not dragged: there is nothing to place, because the cards
          exist already and this only says how they share the surface. They live here because the
          Reactor is where you look for a thing you want, and "put these two side by side" is a
          thing you want. They are hidden until more than one card is up, since a container for
          one thing is just the thing.
        */}
        {(lattice.stage?.molecules.length ?? 0) > 1 && (
          <section className="mb-3">
            <h3 className="px-2 py-1 text-[9px] uppercase lam-dim" style={{ letterSpacing: '0.16em' }}>
              Full screen
            </h3>
            {([
              { mode: 'split' as const, title: 'Full screen split', hint: 'An equal share each.', Icon: StageSplitIcon },
              { mode: 'pip' as const, title: 'Picture in picture', hint: 'One in front, the rest in the corner.', Icon: StagePipIcon },
            ]).map(({ mode, title, hint, Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => dispatch({ kind: 'set-stage-mode', mode })}
                className="flex w-full items-start gap-2 px-2 py-1.5 text-left hover:bg-[rgb(var(--lam-line)/0.12)]"
                style={{ color: lattice.stage?.mode === mode ? 'rgb(var(--lam-accent))' : undefined }}
              >
                <span className="mt-0.5 shrink-0"><Icon /></span>
                <span>
                  <span className="block text-[12px] lam-ink">{title}</span>
                  <span className="block text-[10px] leading-snug lam-dim">{hint}</span>
                </span>
              </button>
            ))}
          </section>
        )}
        {groups.length === 0 && (
          <p className="px-2 py-4 text-[11px] lam-dim">Nothing matches “{query}”.</p>
        )}
        {groups.map(([category, members]) => (
          <section key={category} className="mb-3">
            <h3 className="px-2 py-1 text-[9px] uppercase lam-dim" style={{ letterSpacing: '0.16em' }}>
              {category}
            </h3>
            {members.map((spec) => (
              <div
                key={spec.id}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(ATOM_MIME, spec.id);
                  carry(event, spec.title);
                  event.dataTransfer.effectAllowed = 'copy';
                }}
                role="button"
                tabIndex={0}
                title={target ? `Enter places this in ${target}` : 'Select a cell first, or drag this onto one'}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  onPlace(spec.id);
                }}
                className="group cursor-grab px-2 py-1.5 hover:bg-[rgb(var(--lam-line)/0.12)]"
              >
                <div className="flex items-baseline gap-2">
                  <span className="text-[12px] lam-ink">{spec.title}</span>
                  {spec.origin === 'adapted' && (
                    <span className="text-[9px] lam-dim opacity-70">panel</span>
                  )}
                </div>
                <p className="text-[10px] leading-snug lam-dim">{spec.description}</p>
              </div>
            ))}
          </section>
        ))}
      </div>
    </aside>
  );
}

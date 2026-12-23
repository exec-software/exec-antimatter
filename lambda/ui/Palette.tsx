/**
 * The command palette.
 *
 * Opened with ctrl/cmd-K. It searches two catalogues at once, ranked by the same function the
 * Reactor uses: the things this surface can do, and the atoms it can place. Keeping atoms in here
 * as well as in the Reactor is deliberate — someone who knows what they want should not have to
 * know which drawer it lives in, while the Reactor stays the place you go to browse.
 *
 * It is thin because it can be: a command resolves to operations, and operations are the only way
 * anything changes. See LAM-0001.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { searchAtoms } from '../core/atom';
import { type CommandContext, commands } from '../core/commands';
import { Pin } from './Pin';
import { rank } from '../core/search';
import { catalogue, subscribeCatalogue } from './registry';

export interface PaletteAction {
  id: string;
  title: string;
  description: string;
  category: string;
  run(): void;
}

interface Props {
  open: boolean;
  onClose(): void;
  context: CommandContext;
  onCommand(id: string): void;
  onPlaceAtom(atom: string): void;
}

/**
 * The palette itself: a box you type into and a list of what that matches.
 *
 * Separate from the overlay that usually contains it, because the palette is wanted in two
 * homes. As an overlay it is summoned, used once and dismissed. As a card it stays open, and
 * choosing something leaves it there ready for the next thing -- which is the difference between
 * "what was that command called" and actually working from it.
 *
 * `onDone` is what differs: the overlay closes itself, the card clears the query and waits.
 */
export function PaletteBody({ context, onCommand, onPlaceAtom, onDone, autoFocus = true }: {
  context: CommandContext;
  onCommand(id: string): void;
  onPlaceAtom(atom: string): void;
  onDone(): void;
  autoFocus?: boolean;
}) {
  const open = true;
  const onClose = onDone;
  const specs = useSyncExternalStore(subscribeCatalogue, catalogue, catalogue);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) { setQuery(''); setCursor(0); }
  }, [open]);


  const actions = useMemo<PaletteAction[]>(() => {
    const available = commands().filter((command) => command.available(context));
    const matched = rank(available, query).map((command) => ({
      id: command.id,
      title: command.title,
      description: command.description,
      category: command.category,
      run: () => onCommand(command.id),
    }));

    // Atoms come after commands at equal relevance: a palette that answers "terminal" with
    // "place the terminal" before "close this region" is doing the more useful thing, but a
    // typed verb should still win over a noun.
    const atoms = searchAtoms(specs, query)
      .slice(0, query ? 8 : 5)
      .map((spec) => ({
        id: `atom.${spec.id}`,
        title: context.selected ? `Place ${spec.title}` : `${spec.title} — select a region first`,
        description: spec.description,
        category: 'Atoms',
        run: () => onPlaceAtom(spec.id),
      }));

    return [...matched, ...atoms];
  }, [specs, query, context, onCommand, onPlaceAtom]);

  useEffect(() => {
    if (cursor >= actions.length) setCursor(Math.max(actions.length - 1, 0));
  }, [actions.length, cursor]);

  const choose = (index: number) => {
    const action = actions[index];
    if (!action) return;
    /*
      Cleared here, not by whoever is hosting. The overlay gets this for free by unmounting, so
      it was never written down -- and a pinned palette would have sat there afterwards still
      showing the query you had finished with, which reads as "nothing happened".
    */
    setQuery('');
    setCursor(0);
    onClose();
    action.run();
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
        <input
          autoFocus={autoFocus}
          value={query}
          placeholder="what would you like to do?"
          className="bg-transparent px-4 py-3 text-[13px] outline-none lam-ink"
          style={{ borderBottom: '1px solid rgb(var(--lam-line) / 0.3)' }}
          onChange={(event) => { setQuery(event.target.value); setCursor(0); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); onClose(); }
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setCursor((at) => Math.min(at + 1, actions.length - 1));
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setCursor((at) => Math.max(at - 1, 0));
            }
            if (event.key === 'Enter') { event.preventDefault(); choose(cursor); }
          }}
        />
        <div ref={listRef} className="min-h-0 flex-1 overflow-auto py-1">
          {actions.length === 0 && (
            <p className="px-4 py-3 text-[11px] lam-dim">Nothing here matches “{query}”.</p>
          )}
          {actions.map((action, index) => (
            <button
              key={action.id}
              type="button"
              className="block w-full px-4 py-1.5 text-left"
              style={index === cursor ? { background: 'rgb(var(--lam-line) / 0.16)' } : undefined}
              onMouseEnter={() => setCursor(index)}
              onClick={() => choose(index)}
            >
              <span className="flex items-baseline gap-2">
                <span className="text-[12px] lam-ink">{action.title}</span>
                <span className="ml-auto text-[9px] uppercase lam-dim" style={{ letterSpacing: '0.14em' }}>
                  {action.category}
                </span>
              </span>
              <span className="block text-[10px] leading-snug lam-dim">{action.description}</span>
            </button>
          ))}
        </div>
    </div>
  );
}

/**
 * The palette as an overlay: summoned, used once, dismissed.
 *
 * The backdrop is part of being summoned -- it says the surface is waiting on you, and clicking
 * it is the fastest way to say never mind.
 */
export function Palette({ open, onClose, context, onCommand, onPlaceAtom }: Props) {
  if (!open) return null;
  return (
    <div
      className="absolute inset-0 z-[60] flex items-start justify-center pt-[12vh]"
      style={{ background: 'rgb(var(--lam-field-edge) / 0.45)' }}
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[60vh] w-[520px] flex-col"
        style={{ background: 'rgb(var(--lam-field))', border: '1px solid rgb(var(--lam-line) / 0.4)' }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <PaletteBody
          context={context}
          onCommand={onCommand}
          onPlaceAtom={onPlaceAtom}
          onDone={onClose}
        />
        {/*
          A footer, because the palette has no header to put this in -- and it should not grow
          one. The search box being the first thing is most of why the palette feels fast.
        */}
        <div
          className="flex shrink-0 items-center px-4 py-1.5"
          style={{ borderTop: '1px solid rgb(var(--lam-line) / 0.2)' }}
        >
          <Pin atom="lambda.palette" what="Commands" />
        </div>
      </div>
    </div>
  );
}

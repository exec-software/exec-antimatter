/**
 * The command palette.
 *
 * Opened with ctrl/cmd-K. It searches two catalogues at once, ranked by the same function the
 * Reactor uses: the things this surface can do, and the atoms it can place. Keeping atoms in here
 * as well as in the Reactor is deliberate — someone who knows what they want should not have to
 * know which drawer it lives in, while the Reactor stays the place you go to browse.
 *
 * It is thin because it can be: a command resolves to operations, and operations are the only way
 * anything changes. See HAZ-0001.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { searchAtoms } from '../core/atom';
import { type CommandContext, commands } from '../core/commands';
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

export function Palette({ open, onClose, context, onCommand, onPlaceAtom }: Props) {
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

  if (!open) return null;

  const choose = (index: number) => {
    const action = actions[index];
    if (!action) return;
    onClose();
    action.run();
  };

  return (
    <div
      className="absolute inset-0 z-[60] flex items-start justify-center pt-[12vh]"
      style={{ background: 'rgb(var(--haz-field-edge) / 0.45)' }}
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[60vh] w-[520px] flex-col"
        style={{ background: 'rgb(var(--haz-field))', border: '1px solid rgb(var(--haz-line) / 0.4)' }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <input
          autoFocus
          value={query}
          placeholder="what would you like to do?"
          className="bg-transparent px-4 py-3 text-[13px] outline-none haz-ink"
          style={{ borderBottom: '1px solid rgb(var(--haz-line) / 0.3)' }}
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
            <p className="px-4 py-3 text-[11px] haz-dim">Nothing here matches “{query}”.</p>
          )}
          {actions.map((action, index) => (
            <button
              key={action.id}
              type="button"
              className="block w-full px-4 py-1.5 text-left"
              style={index === cursor ? { background: 'rgb(var(--haz-line) / 0.16)' } : undefined}
              onMouseEnter={() => setCursor(index)}
              onClick={() => choose(index)}
            >
              <span className="flex items-baseline gap-2">
                <span className="text-[12px] haz-ink">{action.title}</span>
                <span className="ml-auto text-[9px] uppercase haz-dim" style={{ letterSpacing: '0.14em' }}>
                  {action.category}
                </span>
              </span>
              <span className="block text-[10px] leading-snug haz-dim">{action.description}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

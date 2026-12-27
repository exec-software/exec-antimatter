/**
 * The menu under the pointer.
 *
 * It is the palette, scoped and placed where you right-clicked. That is the whole design: a
 * command already says what it is called, which group it belongs to, and whether it applies
 * right now, so a second list of actions kept beside the first would be a second description
 * free to disagree with it. The same rule as the plugin packages and the host pages -- derive,
 * do not restate. See LAM-0004.
 *
 * What it adds over the palette is the subject. The palette acts on whatever you last touched;
 * this acts on what is under the pointer, which is the one thing a right-click is unambiguous
 * about. Reaching a region at all used to mean clicking it first and knowing that clicking it
 * selected it, which is why a division you had made was so hard to get rid of again.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Command, type CommandContext, commands } from '../core/commands';

/** Where the menu was asked for, and what it is about. */
export interface ContextTarget {
  x: number;
  y: number;
  /** The region under the pointer, if the click landed in one. */
  cell: string | null;
  /** The card under the pointer, if it landed on one. */
  card: string | null;
}

interface Props {
  at: ContextTarget;
  context: CommandContext;
  onCommand(id: string): void;
  onClose(): void;
  /** Everything else, for when what you want is not one of the few things offered. */
  onMore(): void;
}

/*
  A command says what it acts on, and the menu is what acts on this.

  The first version filtered by category and offered eighteen things, five of which replaced the
  whole surface -- a menu that answers every question is a menu you read instead of use. A
  command that names no subject changes the surface rather than a part of it, and belongs in the
  palette, where you went looking for it on purpose.
*/

export function ContextMenu({ at, context, onCommand, onClose, onMore }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: at.x, top: at.y });
  const [cursor, setCursor] = useState(0);

  const subjects: Command['subject'][] = [at.card ? 'card' : 'core'];
  if (at.cell) subjects.push('cell');
  const available = commands().filter((command) => command.available(context));
  const shown = subjects.flatMap((subject) => available.filter((command) => command.subject === subject));

  /*
    Kept on screen. A menu opened near the right edge would otherwise run off it, and the one
    place that matters is the one place it happens -- the corner of a card, which is exactly
    where somebody right-clicks to get rid of the card.
  */
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const size = element.getBoundingClientRect();
    const host = element.offsetParent?.getBoundingClientRect() ?? { width: window.innerWidth, height: window.innerHeight };
    setPlace({
      left: Math.max(4, Math.min(at.x, host.width - size.width - 4)),
      top: Math.max(4, Math.min(at.y, host.height - size.height - 4)),
    });
  }, [at.x, at.y, shown.length]);

  /*
    Keys, but only while the menu actually has the keyboard.

    The first version listened on the window with capture, which meant Enter ran whatever was
    highlighted no matter where you were typing -- press Enter in the composer with a menu open
    behind it and the surface splits itself in two. A menu that can act on a keystroke aimed at
    something else is worse than a menu with no keys at all, and this one offers to cut a page
    apart. So: the menu takes focus when it opens, handles keys on itself, and closes the moment
    the focus leaves it.
  */
  useEffect(() => { box.current?.focus(); }, []);

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (move) {
      event.preventDefault();
      box.current?.focus();
      setCursor((n) => Math.max(0, Math.min(n + move, shown.length - 1)));
    }
    if (event.key === 'Enter' && event.target === event.currentTarget && shown[cursor]) {
      event.preventDefault();
      onCommand(shown[cursor].id);
      onClose();
    }
  };

  return (
    /* The catcher, so a click anywhere else dismisses without needing a listener on the world. */
    <div
      className="absolute inset-0 z-[120]"
      onMouseDown={onClose}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    >
      <div
        ref={box}
        className="absolute flex w-[232px] flex-col py-1"
        data-preview-occluder="true"
        tabIndex={-1}
        onKeyDown={onKey}
        /* A menu that outlives what it is about is a menu that acts on the wrong thing. */
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) onClose(); }}
        onMouseDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
        style={{
          left: place.left, top: place.top,
          background: 'rgb(var(--lam-field))',
          border: '1px solid rgb(var(--lam-line) / 0.4)',
          boxShadow: '0 8px 24px rgb(0 0 0 / 0.28)',
          outline: 'none',
        }}
      >
        {shown.length === 0 && (
          <p className="px-3 py-2 text-[11px] lam-dim">Nothing applies to what is under the pointer.</p>
        )}
        {shown.map((command, index) => (
          <button
            key={command.id}
            type="button"
            title={command.description}
            className="block w-full px-3 py-1.5 text-left"
            style={index === cursor ? { background: 'rgb(var(--lam-line) / 0.16)' } : undefined}
            onMouseEnter={() => setCursor(index)}
            onFocus={() => setCursor(index)}
            onClick={() => { onCommand(command.id); onClose(); }}
          >
            <span className="text-[12px] lam-ink">{command.title}</span>
          </button>
        ))}
        <button
          type="button"
          className="mt-1 block w-full px-3 py-1.5 text-left"
          style={{ borderTop: '1px solid rgb(var(--lam-line) / 0.25)' }}
          onClick={() => { onClose(); onMore(); }}
        >
          <span className="text-[11px] lam-dim">Everything else…</span>
        </button>
      </div>
    </div>
  );
}

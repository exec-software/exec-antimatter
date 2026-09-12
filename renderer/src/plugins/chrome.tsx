import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { PanelRight, PictureInPicture2, X } from 'lucide-react';
import type { ToolWindowDef } from './types';

/**
 * The chrome around a tool window: a title bar with the actions that move it between docked and
 * floating, and nothing else. The panel inside is identical in both modes, which is the point —
 * a plugin writes one component and the shell decides where it lives.
 */

interface Props {
  definition: ToolWindowDef;
  floating: boolean;
  onFloat(): void;
  onDock(): void;
  onClose(): void;
  /** Set on a floating window so its title bar moves it. */
  onDragStart?(event: ReactPointerEvent): void;
  children: ReactNode;
}

const action = 'rounded p-1 text-ink-3 transition hover:bg-surface-3 hover:text-ink';

export function ToolWindowFrame({ definition, floating, onFloat, onDock, onClose, onDragStart, children }: Props) {
  const Icon = definition.icon;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-2">
      <header
        onPointerDown={onDragStart}
        className={`flex shrink-0 items-center gap-2 border-b border-line px-2.5 py-1.5 ${
          floating ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        <Icon size={13} className="shrink-0 text-primary" />
        <h2 className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-2">
          {definition.title}
        </h2>
        <button
          type="button"
          onClick={floating ? onDock : onFloat}
          title={floating ? 'Dock to the side' : 'Float this window'}
          className={action}
        >
          {floating ? <PanelRight size={12} /> : <PictureInPicture2 size={12} />}
        </button>
        <button type="button" onClick={onClose} title="Hide" className={action}>
          <X size={12} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </section>
  );
}

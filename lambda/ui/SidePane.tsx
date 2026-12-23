/**
 * A summoned screen, in a drawer down the side.
 *
 * Components only -- see LAM-0006.
 *
 * The exception to how the bar's entries arrive (`apps.ts`), and only ever on request. It is a
 * container, which this design does not otherwise have, and the case for it is narrow and real:
 * it takes its space from the edge, pushes nothing, and leaves when you are done, so somebody
 * who thinks of Settings as a drawer can have a drawer without it costing anybody else one.
 *
 * It renders the same atom the card does. There is no second Settings.
 */
import { useEffect, useRef } from 'react';
import type { BarApp } from './apps';
import { renderAtom } from './registry';
import { CornerMarks } from './frame';

export function SidePane({ app, onClose }: { app: BarApp; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <aside
      ref={box}
      className="lam-pane absolute right-0 top-0 z-[55] flex h-full w-[360px] flex-col"
      style={{ background: 'rgb(var(--lam-field) / 0.97)', backdropFilter: 'blur(6px)' }}
      aria-label={app.title}
    >
      <CornerMarks />
      <header className="flex items-baseline gap-2 px-3 py-2">
        <span className="text-[10px] uppercase tracking-[0.14em] lam-dim">{app.title}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          title="Close"
          className="ml-auto text-[11px] lam-dim hover:text-[rgb(var(--lam-accent))]"
        >
          ×
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {app.atoms.map((atom, index) => (
          <div key={atom} className={index > 0 ? 'mt-2' : undefined}>
            {renderAtom({ id: `pane-${app.id}-${index}`, atom, props: {} }, false)}
          </div>
        ))}
      </div>
    </aside>
  );
}

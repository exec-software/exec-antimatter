/**
 * The components behind Lambda's own atoms.
 *
 * Components only, and that is a rule rather than a tidying preference (LAM-0006). A module that
 * exports a component *and* something else cannot be hot replaced: React's Fast Refresh refuses
 * it, invalidates up to whoever imported it, and the surface loses whatever that module was
 * holding. Keeping components and registration in separate files is what buys a swap that keeps
 * the state -- edit a component here and the card redraws with its scroll, its text and its
 * clock intact, without re-registering anything.
 *
 * So: every export in this file is a component. Registration lives in `../atoms.tsx`, which
 * declares none.
 */
import { useEffect, useState } from 'react';
import { allAtoms, walkCells } from '../../core/lattice';
import { useLatticeStore } from '../lattice-state';

export function Pending({ props }: { props: Record<string, unknown> }) {
  const of = typeof props.of === 'string' ? props.of : 'This';
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
      <span className="text-[11px] lam-dim">{of}</span>
      <span className="text-[10px] lam-dim opacity-60">not an atom yet — still in the legacy shell</span>
    </div>
  );
}

/** What the arrangement currently is. Useful while building Lambda, and reflexive on purpose. */
export function LatticeReadout() {
  const { lattice, canUndo, canRedo } = useLatticeStore();
  const cells = [...walkCells(lattice.root)].length;
  const atoms = allAtoms(lattice).length;
  return (
    <div className="flex h-full flex-col justify-center gap-2 px-3">
      <div className="lam-display text-3xl">{atoms}</div>
      <div className="text-[10px] uppercase lam-dim" style={{ letterSpacing: '0.14em' }}>atoms placed</div>
      <div className="lam-figures mt-2 space-y-1 text-[10px] lam-dim">
        <div>{cells} cells</div>
        <div>revision {lattice.revision}</div>
        <div>{canUndo ? 'undo available' : 'nothing to undo'}{canRedo ? ', redo available' : ''}</div>
      </div>
    </div>
  );
}

/** Text that stays where you put it. The simplest thing that proves props persist. */
export function Note({ instance, props }: { instance: { id: string }; props: Record<string, unknown> }) {
  const { dispatch } = useLatticeStore();
  const text = typeof props.text === 'string' ? props.text : '';
  return (
    <textarea
      className="h-full w-full resize-none bg-transparent px-3 py-2 text-[12px] outline-none lam-ink"
      style={{ border: 'none' }}
      value={text}
      placeholder="…"
      onChange={(event) => dispatch({
        kind: 'set-atom-props', atom: instance.id, props: { ...props, text: event.target.value },
      })}
    />
  );
}

/**
 * The clock, as a worked example of the display role: one large figure, tabular, with its
 * secondary information smaller and dimmer beneath. Repeatable, so two of them with different
 * zones demonstrate that one atom type is many instances.
 */
export function Clock({ props }: { props: Record<string, unknown> }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const zone = typeof props.zone === 'string' && props.zone ? props.zone : undefined;
  let time: string;
  let label: string;
  try {
    time = now.toLocaleTimeString('en-GB', { hour12: false, timeZone: zone });
    label = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // An unknown zone is the person's typing, not a fault: show this machine's time and say so.
    time = now.toLocaleTimeString('en-GB', { hour12: false });
    label = `${zone} is not a time zone`;
  }
  return (
    <div className="flex h-full flex-col items-center justify-center">
      <div className="lam-display text-4xl">{time}</div>
      <div className="mt-1 text-[10px] lam-dim">{label}</div>
    </div>
  );
}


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
import { publish, useInput } from '../flow';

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
  const own = typeof props.text === 'string' ? props.text : '';
  /*
    Wired input wins over typed text while something is feeding it, and the note says so rather
    than quietly refusing to accept typing -- a text box that ignores the keyboard with no
    explanation is the worst version of this.
  */
  const fed = useInput<string>(instance.id, 'text');
  const text = fed !== undefined ? String(fed) : own;
  useEffect(() => { publish(instance.id, 'written', text); }, [instance.id, text]);
  return (
    <>
    {fed !== undefined && (
      <span className="pointer-events-none absolute right-1.5 top-1 z-10 text-[9px] uppercase tracking-wider lam-dim">
        wired
      </span>
    )}
    <textarea
      className="h-full w-full resize-none bg-transparent px-3 py-2 text-[12px] outline-none lam-ink"
      style={{ border: 'none' }}
      value={text}
      placeholder="…"
      readOnly={fed !== undefined}
      onChange={(event) => dispatch({
        kind: 'set-atom-props', atom: instance.id, props: { ...props, text: event.target.value },
      })}
    />
    </>
  );
}

/**
 * The clock, as a worked example of the display role: one large figure, tabular, with its
 * secondary information smaller and dimmer beneath. Repeatable, so two of them with different
 * zones demonstrate that one atom type is many instances.
 */
export function Clock({ instance, props }: { instance: { id: string }; props: Record<string, unknown> }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  /*
    Publishing is one line, and it should stay one line.

    Anything an atom already computes for itself can be offered to the rest of the surface at
    almost no cost, and the moment producing a value costs an atom real work -- a schema, a
    registration, a lifecycle -- the honest answer for most atoms becomes "not worth it" and the
    wiring layer stays empty.
  */
  useEffect(() => { publish(instance.id, 'time', now.toISOString()); }, [instance.id, now]);
  const zone = typeof props.zone === 'string' && props.zone ? props.zone : undefined;
  const hour12 = props.hours === '12';
  // `seconds` defaults to true, and the schema says so; an explicit false is the only way off.
  const shape: Intl.DateTimeFormatOptions = {
    hour12,
    hour: '2-digit',
    minute: '2-digit',
    ...(props.seconds === false ? {} : { second: '2-digit' }),
  };
  let time: string;
  let label: string;
  try {
    time = now.toLocaleTimeString('en-GB', { ...shape, timeZone: zone });
    label = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // An unknown zone is the person's typing, not a fault: show this machine's time and say so.
    time = now.toLocaleTimeString('en-GB', shape);
    label = `${zone} is not a time zone`;
  }
  return (
    <div className="flex h-full flex-col items-center justify-center">
      <div className="lam-display text-4xl">{time}</div>
      <div className="mt-1 text-[10px] lam-dim">{label}</div>
    </div>
  );
}


/**
 * The atoms Lambda brings itself.
 *
 * Deliberately few. Most of the catalogue arrives by adapting the existing plugin panels, and the
 * ones here exist to make the contract real rather than to fill a shelf: one that reads its own
 * document, one that holds text, one that is a placeholder and says so, and one that exists to
 * show what a reading should look like under LAM-0002.
 */
import { useEffect, useState } from 'react';
import { registerDoomAtom } from './atoms/doom';
import { registerChatAtoms } from './atoms/chat';
import { allAtoms, walkCells } from '../core/lattice';
import { useLatticeStore } from './lattice-state';
import { DEFAULT_IDENTITY, Identity } from './Identity';
import { registerAtom } from './registry';

/**
 * A seat with nothing in it yet.
 *
 * The default preset uses this for the chat seats. A placeholder that names what belongs there is
 * worth more than a convincing fake: it keeps the preset honest about how far Lambda has got.
 */
function Pending({ props }: { props: Record<string, unknown> }) {
  const of = typeof props.of === 'string' ? props.of : 'This';
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
      <span className="text-[11px] lam-dim">{of}</span>
      <span className="text-[10px] lam-dim opacity-60">not an atom yet — still in the legacy shell</span>
    </div>
  );
}

/** What the arrangement currently is. Useful while building Lambda, and reflexive on purpose. */
function LatticeReadout() {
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
function Note({ instance, props }: { instance: { id: string }; props: Record<string, unknown> }) {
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
function Clock({ props }: { props: Record<string, unknown> }) {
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

export function registerNativeAtoms(): void {
  registerDoomAtom();
  registerChatAtoms();
  registerAtom({
    id: 'lambda.pending',
    title: 'Pending',
    description: 'Marks a seat for something that has not become an atom yet.',
    keywords: ['placeholder', 'seat', 'todo'],
    category: 'Lambda',
    origin: 'native',
    accepts: { of: { type: 'string', description: 'What belongs here', default: 'This' } },
    size: { width: 0.3, height: 0.2 },
    repeatable: true,
  }, ({ props }) => <Pending props={props} />);

  registerAtom({
    id: 'lambda.lattice',
    title: 'This arrangement',
    description: 'How many atoms and cells are on this lattice, and what can be undone.',
    keywords: ['lattice', 'layout', 'debug', 'arrangement'],
    category: 'Lambda',
    origin: 'native',
    accepts: {},
    size: { width: 0.2, height: 0.25, minPixels: { width: 120, height: 110 } },
    repeatable: false,
  }, () => <LatticeReadout />);

  registerAtom({
    id: 'lambda.note',
    title: 'Note',
    description: 'Text that stays where you put it.',
    keywords: ['note', 'text', 'scratch', 'memo'],
    category: 'Lambda',
    origin: 'native',
    accepts: { text: { type: 'string', description: 'The note', default: '' } },
    size: { width: 0.22, height: 0.18 },
    repeatable: true,
  }, ({ instance, props }) => <Note instance={instance} props={props} />);

  registerAtom({
    id: 'lambda.identity',
    title: 'Who this is',
    description: 'The person this surface belongs to.',
    keywords: ['user', 'profile', 'avatar', 'identity', 'account', 'who'],
    category: 'Lambda',
    origin: 'native',
    accepts: { name: { type: 'string', description: 'The name to show', default: DEFAULT_IDENTITY } },
    size: { width: 0.12, height: 0.14, minPixels: { width: 90, height: 90 } },
    repeatable: false,
  }, ({ props }) => (
    <div className="flex h-full items-center justify-center">
      <Identity name={typeof props.name === 'string' && props.name ? props.name : DEFAULT_IDENTITY} />
    </div>
  ));

  registerAtom({
    id: 'lambda.clock',
    title: 'Clock',
    description: 'The time, here or anywhere.',
    keywords: ['clock', 'time', 'zone', 'utc'],
    category: 'Lambda',
    origin: 'native',
    accepts: { zone: { type: 'string', description: 'An IANA time zone, or blank for this machine' } },
    size: { width: 0.18, height: 0.16, minPixels: { width: 130, height: 70 } },
    repeatable: true,
  }, ({ props }) => <Clock props={props} />);
}

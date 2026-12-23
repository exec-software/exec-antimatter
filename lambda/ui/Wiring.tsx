/**
 * The wiring layer.
 *
 * Components only -- see LAM-0006.
 *
 * Drawn over the desktop, not instead of it. The cards stay exactly where they are, still
 * showing what they show; what this adds is the connection points they already had and the
 * connections already between them.
 *
 * ## Making this usable by somebody who has never seen a node editor
 *
 * The thing that makes node editors hard is not the lines. It is that nothing tells you what is
 * possible, so you learn the rules by failing: drag, drop, nothing happens, no explanation. Two
 * decisions here, both cheap:
 *
 * - While a connection is being dragged, every port that **cannot** take it fades out. You are
 *   left looking at the answer rather than at the whole surface.
 * - A port that is refused still says why on hover, because "that one is dim" is not an
 *   explanation and the reason is usually one short sentence.
 *
 * Geometry comes from the page -- `data-atom` on each atom, measured against this overlay --
 * rather than from a second model of where things are. The layout is already solved by flexbox,
 * by the field's placements, by whatever a split decided, and a parallel copy would be a second
 * thing to keep right.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Endpoint, type Port, compatible, wouldCycle } from '../core/wiring';
import { watchFlow } from './flow';
import type { Lattice } from '../core/lattice';
import { atomSpec } from './registry';
import { inspect } from '../core/control';
import { useLatticeStore } from './lattice-state';

/** How far a stud sits outside its card's edge. See `studs`. */
const STAND_OFF = 6;

/** A port, where it is on screen, and whose it is. */
interface Stud {
  atom: string;
  port: Port;
  x: number;
  y: number;
}

/** Every atom on the page that declares ports, measured where it actually is. */
/**
 * The surface the overlay is drawn over.
 *
 * The overlay is a sibling of the cards, not their ancestor -- it has to be, or it would be
 * inside one of them -- so it must look upward to find them. Searching within itself finds
 * nothing, silently, which is a good way to spend an hour being sure the registry is broken.
 */
const surfaceOf = (overlay: HTMLElement): HTMLElement => overlay.parentElement ?? overlay;

function studs(root: HTMLElement, lattice: Lattice): Stud[] {
  /*
    Which atom type each instance is, from `inspect` rather than from a walk written here.
    The first version of this walked the lattice by hand and quietly found nothing -- cells nest
    four different ways and a second traversal is a second thing to get wrong. There is already
    one that is tested.
  */
  const placed = new Map(inspect(lattice).atoms.map((atom) => [atom.instance, atom.atom]));
  const frame = root.getBoundingClientRect();
  const found: Stud[] = [];
  for (const node of Array.from(surfaceOf(root).querySelectorAll<HTMLElement>('[data-atom]'))) {
    const id = node.dataset.atom;
    if (!id) continue;
    const instance = placed.get(id);
    const ports = instance ? atomSpec(instance)?.ports : undefined;
    if (!ports?.length) continue;

    const box = node.getBoundingClientRect();
    const ins = ports.filter((port) => port.direction === 'in');
    const outs = ports.filter((port) => port.direction === 'out');
    // Inputs down the left, outputs down the right. Left to right is the direction everything
    // else about this surface already reads in, and a value arriving on the right would be
    // drawing a line backwards across its own card.
    /*
      Nudged outward past the card edge, which matters more than it sounds. In a docked
      arrangement two cards share a boundary, so an input and the neighbouring output land on the
      same pixel column and become one unhittable target. Six pixels each way is the difference
      between a connection you can make and one you have to fight for.
    */
    ins.forEach((port, index) => found.push({
      atom: id, port,
      x: box.left - frame.left - STAND_OFF,
      y: box.top - frame.top + (box.height * (index + 1)) / (ins.length + 1),
    }));
    outs.forEach((port, index) => found.push({
      atom: id, port,
      x: box.right - frame.left + STAND_OFF,
      y: box.top - frame.top + (box.height * (index + 1)) / (outs.length + 1),
    }));
  }
  return found;
}

/** A value, short enough to read in passing. */
function short(value: unknown): string {
  const text = typeof value === 'string' ? value : (() => {
    try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
  })();
  return text.length > 26 ? `${text.slice(0, 26)}…` : text;
}

/** A line from one point to another, bowed horizontally so crossings stay readable. */
function curve(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const reach = Math.max(28, Math.min(140, Math.abs(to.x - from.x) * 0.5));
  return `M ${from.x} ${from.y} C ${from.x + reach} ${from.y}, ${to.x - reach} ${to.y}, ${to.x} ${to.y}`;
}

export function Wiring({ lattice }: { lattice: Lattice }) {
  const { dispatch } = useLatticeStore();
  const root = useRef<HTMLDivElement>(null);
  const [points, setPoints] = useState<Stud[]>([]);
  const [drag, setDrag] = useState<{ from: Stud; x: number; y: number } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  /*
    What has just moved, per bond.

    The one thing that makes a node graph legible to somebody who has never seen one: you can
    *watch* the value go. A static diagram asks you to believe that something is happening along
    a line; a thing travelling along the line is the claim and the evidence at once, and nobody
    has to be told how to read it.

    Keyed by bond and bumped per arrival, so React restarts the animation rather than leaving it
    half-played -- a pulse that does not retrigger reads as "it stopped working".
  */
  const [moved, setMoved] = useState<Record<string, { seq: number; value: unknown }>>({});
  useEffect(() => watchFlow(({ bond, value }) => {
    setMoved((current) => ({ ...current, [bond]: { seq: (current[bond]?.seq ?? 0) + 1, value } }));
  }), []);

  /*
    Re-measured whenever the page could have moved: a card dragged, a split resized, the window
    changed, an atom swapped. Cheap enough to do on all of them, and a connection drawn to where
    a card used to be is worse than any amount of measuring.
  */
  const measure = useCallback(() => {
    if (root.current) setPoints(studs(root.current, lattice));
  }, [lattice]);

  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    if (!root.current) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    for (const node of Array.from(surfaceOf(root.current).querySelectorAll('[data-atom]'))) observer.observe(node);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure]);

  const bonds = lattice.bonds ?? [];
  const find = (end: Endpoint) => points.find((stud) => stud.atom === end.atom && stud.port.id === end.port);

  /** Whether a stud could take what is currently being dragged, and why not if it could not. */
  const fitness = (stud: Stud): { ok: boolean; because?: string } => {
    if (!drag) return { ok: true };
    if (stud.atom === drag.from.atom && stud.port.id === drag.from.port.id) return { ok: true };
    const fit = compatible(drag.from.port, stud.port, bonds, { atom: stud.atom, port: stud.port.id });
    if (!fit.compatible) return { ok: false, because: fit.because };
    if (wouldCycle(bonds, { atom: drag.from.atom, port: drag.from.port.id }, { atom: stud.atom, port: stud.port.id })) {
      return { ok: false, because: 'that would make a loop' };
    }
    return { ok: true };
  };

  const join = (to: Stud) => {
    const fit = fitness(to);
    if (!fit.ok) { setRefused(fit.because ?? 'those will not join'); return; }
    if (!drag) return;
    dispatch({
      kind: 'connect',
      from: { atom: drag.from.atom, port: drag.from.port.id },
      to: { atom: to.atom, port: to.port.id },
      ports: { from: drag.from.port, to: to.port },
    });
    setRefused(null);
  };

  return (
    <div
      ref={root}
      className="absolute inset-0 z-[60]"
      /* Pointer events only where there is something to hit: the cards below stay usable. */
      style={{ pointerEvents: drag ? 'auto' : 'none' }}
      onPointerMove={(event) => {
        if (!drag || !root.current) return;
        const frame = root.current.getBoundingClientRect();
        setDrag({ ...drag, x: event.clientX - frame.left, y: event.clientY - frame.top });
      }}
      onPointerUp={() => { setDrag(null); }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {bonds.map((bond) => {
          const from = find(bond.from);
          const to = find(bond.to);
          if (!from || !to) return null;
          const path = curve(from, to);
          const pulse = moved[bond.id];
          return (
            <g key={bond.id} className="lam-bond" style={{ pointerEvents: 'stroke' }}>
              {/* A wide invisible stroke under the visible one: a 2px line is not a target. */}
              <path d={path} fill="none" stroke="transparent" strokeWidth={14}
                onClick={() => dispatch({ kind: 'disconnect', bond: bond.id })} />
              <path d={path} fill="none" strokeWidth={1.5}
                stroke="rgb(var(--lam-accent))" className="lam-bond-line" />
              {pulse && (
                /*
                  Travelling along the wire itself, by `animateMotion`, so the dot follows the
                  curve exactly rather than approximating it. Keyed on the arrival count, which
                  is what restarts it.
                */
                <circle key={pulse.seq} r={3.5} fill="rgb(var(--lam-accent))" className="lam-pulse">
                  <animateMotion dur="0.55s" fill="freeze" path={path} />
                </circle>
              )}
            </g>
          );
        })}
        {bonds.map((bond) => {
          const to = find(bond.to);
          const pulse = moved[bond.id];
          if (!to || !pulse) return null;
          return (
            /* What went past, for a moment. Seeing the value is most of understanding the wire. */
            <text
              key={`${bond.id}:${pulse.seq}`}
              x={to.x + 10}
              y={to.y - 7}
              className="lam-pulse-said"
              style={{ fill: 'rgb(var(--lam-accent))', fontSize: 9, fontFamily: 'ui-monospace, monospace' }}
            >
              {short(pulse.value)}
            </text>
          );
        })}
        {drag && (
          <path
            d={curve(drag.from, { x: drag.x, y: drag.y })}
            fill="none" strokeWidth={1.5} strokeDasharray="4 3"
            stroke="rgb(var(--lam-accent))"
          />
        )}
      </svg>

      {points.map((stud) => {
        const fit = fitness(stud);
        const title = fit.ok
          ? `${stud.port.title} — ${stud.port.carries.join(', ')}`
          : fit.because;
        return (
          <button
            key={`${stud.atom}:${stud.port.id}`}
            type="button"
            title={title}
            aria-label={title}
            className={`lam-stud absolute ${fit.ok ? '' : 'lam-stud-no'}`}
            style={{ left: stud.x, top: stud.y, pointerEvents: 'auto' }}
            onPointerDown={(event) => {
              event.stopPropagation();
              event.preventDefault();
              if (stud.port.direction !== 'out') return;
              setRefused(null);
              setDrag({ from: stud, x: stud.x, y: stud.y });
            }}
            onPointerUp={(event) => { event.stopPropagation(); if (drag) join(stud); setDrag(null); }}
          />
        );
      })}

      {refused && (
        <p
          className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 text-[11px]"
          style={{ background: 'rgb(var(--lam-field))', boxShadow: 'inset 0 0 0 1px rgb(198 54 44 / 0.7)', pointerEvents: 'auto' }}
          role="status"
        >
          {refused}
        </p>
      )}
    </div>
  );
}

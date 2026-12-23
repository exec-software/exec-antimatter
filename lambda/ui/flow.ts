/**
 * What actually moves along a bond.
 *
 * Scope: universal. The wiring layer lets somebody draw a connection; this is the part that
 * makes the connection mean something. Without it the layer is a diagram, which is a convincing
 * thing to build by accident -- it looks finished from every angle except the one that matters.
 *
 * ## Push, not pull
 *
 * An atom publishes when it has something; anything wired to it hears immediately. The
 * alternative -- consumers polling, or a graph evaluated on a schedule -- is better for a
 * compiler and worse for an interface, because an interface's whole job is that the screen
 * already shows what is true.
 *
 * The cost of pushing is that a cycle is an infinite loop rather than a fixed point, which is
 * why `wouldCycle` refuses one at the moment it would be drawn. When this becomes pull-based,
 * that refusal can be relaxed, and the note in `core/wiring.ts` says so.
 *
 * ## Why permission is not asked here
 *
 * The decision was made when the connection was made. `connect` is classified as `execute` and
 * goes through the policy chain, because joining two pieces that never agreed about each other
 * is the moment somebody supplies the consent neither vendor could. Asking again per value would
 * be both useless and unusable -- a prompt per tick is a prompt nobody reads.
 *
 * ## Why last-value-wins is kept
 *
 * A card that arrives after a value was sent would otherwise show nothing until the next one,
 * which for a once-a-minute source means a minute of looking at an empty card and concluding the
 * wiring is broken. The last value is held so a new subscriber gets it at once.
 */
import { useEffect, useState } from 'react';
import type { Bond, Endpoint } from '../core/wiring';

type Key = string;
const key = (end: Endpoint): Key => `${end.atom}:${end.port}`;

/** What is currently on each output, so a late subscriber is not left blank. */
const held = new Map<Key, unknown>();
const listeners = new Map<Key, Set<(value: unknown) => void>>();

/**
 * The connections in force.
 *
 * Kept here rather than read from the store, because publishing happens outside React -- in a
 * timer, in a callback, in whatever the atom is doing -- and a module that needed a hook to
 * deliver a value would push that constraint onto every atom that produces one.
 */
let wires: readonly Bond[] = [];

export function useWires(bonds: readonly Bond[] | undefined): void {
  // Called by the shell on every document change. Cheap, and always current.
  wires = bonds ?? [];
}

/**
 * Something moved along a bond.
 *
 * Separate from the value listeners because this is for watching the system rather than taking
 * part in it: the wiring layer shows a value travelling, the instruments could count throughput.
 * A consumer gets a value; a watcher gets the fact that a value went somewhere.
 */
export type Movement = { bond: string; value: unknown; at: number };
const watchers = new Set<(movement: Movement) => void>();

export function watchFlow(watcher: (movement: Movement) => void): () => void {
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
}

/** An atom has something. Everything wired to this output hears it. */
export function publish(atom: string, port: string, value: unknown): void {
  const from = key({ atom, port });
  held.set(from, value);
  for (const bond of wires) {
    if (bond.from.atom !== atom || bond.from.port !== port) continue;
    const to = key(bond.to);
    held.set(to, value);
    const heard = listeners.get(to);
    if (heard) for (const listener of heard) listener(value);
    if (watchers.size) {
      const movement: Movement = { bond: bond.id, value, at: Date.now() };
      for (const watcher of watchers) watcher(movement);
    }
  }
  // An output can also be watched directly, which is how the instruments show what is on a wire.
  const watching = listeners.get(from);
  if (watching) for (const listener of watching) listener(value);
}

export function subscribe(atom: string, port: string, listener: (value: unknown) => void): () => void {
  const at = key({ atom, port });
  let set = listeners.get(at);
  if (!set) { set = new Set(); listeners.set(at, set); }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) listeners.delete(at);
  };
}

export const valueAt = (atom: string, port: string): unknown => held.get(key({ atom, port }));

/**
 * What an atom's input currently carries.
 *
 * The whole consumer side, in one hook. `undefined` means nothing is wired to it or nothing has
 * been sent yet, and an atom should treat that as "carry on as you were" rather than as an
 * error: being unwired is the normal state of most ports most of the time.
 */
export function useInput<T = unknown>(atom: string, port: string): T | undefined {
  const [value, setValue] = useState<T | undefined>(() => valueAt(atom, port) as T | undefined);
  useEffect(() => {
    setValue(valueAt(atom, port) as T | undefined);
    return subscribe(atom, port, (next) => setValue(next as T));
  }, [atom, port]);
  return value;
}

/** For the instruments: everything currently sitting on a wire. */
export const onTheWires = (): ReadonlyArray<{ at: string; value: unknown }> =>
  [...held.entries()].map(([at, value]) => ({ at, value }));

/** Dropped when a bond goes, so a stale value cannot reappear if it is drawn again. */
export function forgetWire(bond: Bond): void {
  held.delete(key(bond.to));
}

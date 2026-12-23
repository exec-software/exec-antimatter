/**
 * The lattice in the renderer: one store, one dispatch, one undo stack.
 *
 * Everything that changes the arrangement calls `dispatch`, which calls `applyOperation`. There is
 * no second path, and that is the point — see HAZ-0001. A refusal is kept rather than thrown so
 * the surface can say why a drop was not allowed, and so an agent gets the same sentence a person
 * would read.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { type Lattice, validateLattice } from '../core/lattice';
import { type Operation, applyOperation, applyOperations } from '../core/operations';
import { defaultLattice } from '../core/presets';

const STORAGE_KEY = 'antimatter.hazmat.lattice';
const UNDO_DEPTH = 50;

export interface LatticeStore {
  lattice: Lattice;
  /** Applies an operation. Returns null on success, or why it was refused. */
  dispatch(operation: Operation): string | null;
  /**
   * Applies several as one step: all of them or none.
   *
   * Docking a card is a split and a move, and half of that is not a state anyone should be able to
   * reach -- a region divided for a card that never arrived. It is also one undo, which is what
   * someone who made one gesture expects.
   */
  dispatchAll(operations: Operation[]): string | null;
  /** The last refusal, for showing the person what the surface would not do. */
  refusal: string | null;
  clearRefusal(): void;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** Replaces the whole arrangement — loading a preset, or an agent proposing one. */
  replace(lattice: Lattice): string | null;
}

const StoreContext = createContext<LatticeStore | null>(null);

export function useLatticeStore(): LatticeStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('Hazmat surfaces must be rendered inside a LatticeProvider.');
  return store;
}

function load(): Lattice {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultLattice();
    const parsed = JSON.parse(raw) as Lattice;
    const problems = validateLattice(parsed);
    if (problems.length) {
      // A stored arrangement that no longer validates is the format having moved under it. Say so
      // and start from the default rather than showing a broken surface: the alternative is an
      // interface that cannot be used to fix itself.
      console.warn('[hazmat] stored lattice rejected, starting from the default preset', problems);
      return defaultLattice();
    }
    return parsed;
  } catch (error) {
    console.warn('[hazmat] could not read the stored lattice', error);
    return defaultLattice();
  }
}

export function LatticeProvider({ children }: { children: ReactNode }) {
  const [lattice, setLattice] = useState<Lattice>(load);
  const [refusal, setRefusal] = useState<string | null>(null);
  const past = useRef<Lattice[]>([]);
  const future = useRef<Lattice[]>([]);
  const [depths, setDepths] = useState({ past: 0, future: 0 });

  const remember = useCallback((previous: Lattice, next: Lattice) => {
    past.current = [...past.current.slice(-(UNDO_DEPTH - 1)), previous];
    future.current = [];
    setDepths({ past: past.current.length, future: 0 });
    setLattice(next);
  }, []);

  const dispatch = useCallback((operation: Operation): string | null => {
    let outcome: string | null = null;
    setLattice((current) => {
      const result = applyOperation(current, operation);
      if (!result.ok) {
        outcome = result.reason;
        return current;
      }
      past.current = [...past.current.slice(-(UNDO_DEPTH - 1)), current];
      future.current = [];
      return result.lattice;
    });
    setDepths({ past: past.current.length, future: future.current.length });
    setRefusal(outcome);
    return outcome;
  }, []);

  const dispatchAll = useCallback((operations: Operation[]): string | null => {
    let outcome: string | null = null;
    setLattice((current) => {
      const result = applyOperations(current, operations);
      if (!result.ok) {
        outcome = result.reason;
        return current;
      }
      past.current = [...past.current.slice(-(UNDO_DEPTH - 1)), current];
      future.current = [];
      return result.lattice;
    });
    setDepths({ past: past.current.length, future: future.current.length });
    setRefusal(outcome);
    return outcome;
  }, []);

  const replace = useCallback((next: Lattice): string | null => {
    const problems = validateLattice(next);
    if (problems.length) {
      const reason = `that arrangement is not valid: ${problems[0].path} ${problems[0].problem}`;
      setRefusal(reason);
      return reason;
    }
    setLattice((current) => {
      remember(current, next);
      return next;
    });
    return null;
  }, [remember]);

  const undo = useCallback(() => {
    setLattice((current) => {
      const previous = past.current[past.current.length - 1];
      if (!previous) return current;
      past.current = past.current.slice(0, -1);
      future.current = [...future.current, current];
      setDepths({ past: past.current.length, future: future.current.length });
      return previous;
    });
  }, []);

  const redo = useCallback(() => {
    setLattice((current) => {
      const next = future.current[future.current.length - 1];
      if (!next) return current;
      future.current = future.current.slice(0, -1);
      past.current = [...past.current, current];
      setDepths({ past: past.current.length, future: future.current.length });
      return next;
    });
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lattice));
    } catch (error) {
      console.warn('[hazmat] could not store the lattice', error);
    }
  }, [lattice]);

  const store = useMemo<LatticeStore>(() => ({
    lattice, dispatch, dispatchAll, refusal, clearRefusal: () => setRefusal(null),
    undo, redo, canUndo: depths.past > 0, canRedo: depths.future > 0, replace,
  }), [lattice, dispatch, dispatchAll, refusal, undo, redo, depths, replace]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

/** Clears the stored arrangement. Used by "start again" in Hazmat's own settings. */
export function forgetStoredLattice(): void {
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* nothing to forget */ }
}

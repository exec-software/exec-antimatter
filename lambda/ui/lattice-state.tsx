/**
 * The page in the renderer: one store, one dispatch, one undo stack, and the shelf of saved
 * arrangements the open one came from.
 *
 * Everything that changes the arrangement calls `dispatch`, which calls `applyOperation`. There is
 * no second path, and that is the point -- see LAM-0001. A refusal is kept rather than thrown so
 * the surface can say why a drop was not allowed, and so an agent gets the same sentence a person
 * would read.
 */
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { type Lattice, validateLattice } from '../core/lattice';
import { renameSaved, storedUnderEitherName } from './renamed';
import {
  type Library, type View, activeView, addView, describeView, libraryOf, neighbourView,
  openView as openIn, readLibrary, recordActive, removeView as removeIn, renameView as renameIn,
  searchViews,
} from '../core/library';
import { type ApplyOptions, type Operation, applyOperation, applyOperations } from '../core/operations';
import { atomSpec } from './registry';
import { shippedLattice } from '../core/presets';

const renameSavedOrNull = (raw: string | null) => (raw === null ? null : renameSaved(raw));

const STORAGE_KEY = 'antimatter.lambda.views';
/** What a single arrangement was stored under before the shelf existed. Read once, then migrated. */
const LEGACY_KEY = 'antimatter.lambda.lattice';
const UNDO_DEPTH = 50;

/*
  Every operation from this store can see what ports an atom declares.

  One place, so that connecting works the same whoever asked -- a drag in the wiring layer, a
  command, an agent through the harness. The alternative, which is what was there, is that the
  caller supplies the port descriptors, and then only the caller that happens to be holding them
  can connect anything.
*/
const WITH_REGISTRY: ApplyOptions = { portsOf: (atom) => atomSpec(atom)?.ports };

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
  /**
   * Saved, but not undoable.
   *
   * For a change somebody did not experience as an edit -- clicking a card to bring it forward
   * is part of the arrangement and is kept, but undo has to mean "undo what I changed", not
   * "undo what I looked at".
   */
  dispatchQuietly(operation: Operation): string | null;
  /** The last refusal, for showing the person what the surface would not do. */
  refusal: string | null;
  clearRefusal(): void;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  /** Replaces the whole arrangement in place -- loading a preset, or an agent proposing one. */
  replace(lattice: Lattice): string | null;
  /** Keep an arrangement somebody else made, as its own, and open it. */
  adopt(name: string, lattice: Lattice): string | null;

  // The shelf.
  views: View[];
  activeId: string;
  open(id: string): void;
  /**
   * Open the arrangement one step along the shelf: the album flick.
   *
   * A step rather than an id, because the caller is a key press and a key press does not know
   * what it is going to land on. It also must not: holding the chord sends several presses
   * before React has re-rendered once, and anything that worked out the destination from the
   * arrangement it could see would send every one of them to the same place.
   */
  flick(step: number): void;
  saveAs(name: string): void;
  rename(id: string, name: string): void;
  /** What an arrangement is for, in the person's own words. Empty removes it. */
  describe(id: string, note: string): void;
  remove(id: string): void;
  search(query: string): View[];
}

const StoreContext = createContext<LatticeStore | null>(null);

export function useLatticeStore(): LatticeStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error('Lambda surfaces must be rendered inside a LatticeProvider.');
  return store;
}

function load(): Library {
  try {
    // Saved arrangements name their atoms, and the atoms were renamed with everything else.
    // Without this a person's own pages open with every card missing. See `renamed.ts`.
    const stored = storedUnderEitherName(STORAGE_KEY);
    const library = readLibrary(
      renameSavedOrNull(stored ?? storedUnderEitherName(LEGACY_KEY)),
      shippedLattice,
    );
    const open = activeView(library);
    const problems = open ? validateLattice(open.lattice) : [{ path: '', problem: 'missing' }];
    if (problems.length) {
      // A stored arrangement that no longer validates is the format having moved under it. Say so
      // and start from the default rather than showing a broken surface: the alternative is an
      // interface that cannot be used to fix itself.
      console.warn('[lambda] stored arrangement rejected, starting from the default', problems);
      return libraryOf(shippedLattice());
    }
    return library;
  } catch (error) {
    console.warn('[lambda] could not read the saved arrangements', error);
    return libraryOf(shippedLattice());
  }
}

export function LatticeProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState<Library>(load);
  const liveLibrary = useRef(library);
  const [refusal, setRefusal] = useState<string | null>(null);
  const past = useRef<Lattice[]>([]);
  const future = useRef<Lattice[]>([]);
  const [depths, setDepths] = useState({ past: 0, future: 0 });

  const lattice = activeView(library)?.lattice ?? shippedLattice();

  // Commands can run in one React batch. Read the previous command's result immediately and
  // keep history changes out of React's updater, which can run more than once.
  const updateLibrary = useCallback((change: (current: Library) => Library) => {
    const next = change(liveLibrary.current);
    liveLibrary.current = next;
    setLibrary(next);
  }, []);

  const noteDepths = useCallback(() => {
    setDepths({ past: past.current.length, future: future.current.length });
  }, []);

  /**
   * Every change to the open arrangement lands here, so the shelf is written in one place.
   *
   * `quiet` keeps a change out of the undo stack. For things somebody did not experience as an
   * edit: clicking a card brings it to the front, and that is saved -- it is part of the
   * arrangement -- but undo has to mean "undo what I just changed", not "undo what I just
   * looked at". A stack full of raises is a stack you cannot use.
   *
   * It leaves the redo future alone for the same reason. Undoing something and then clicking a
   * card should not cost you the redo.
   */
  const commit = useCallback((change: (current: Lattice) => Lattice | string, quiet = false) => {
    const open = activeView(liveLibrary.current);
    if (!open) return null;
    const next = change(open.lattice);
    if (typeof next === 'string') {
      setRefusal(next);
      return next;
    }
    if (!quiet) {
      past.current = [...past.current.slice(-(UNDO_DEPTH - 1)), open.lattice];
      future.current = [];
      noteDepths();
    }
    updateLibrary((current) => recordActive(current, next));
    setRefusal(null);
    return null;
  }, [noteDepths, updateLibrary]);

  const dispatch = useCallback((operation: Operation): string | null => commit((current) => {
    const result = applyOperation(current, operation, WITH_REGISTRY);
    return result.ok ? result.lattice : result.reason;
  }), [commit]);

  /** An operation that is saved but not undoable: see `commit`. */
  const dispatchQuietly = useCallback((operation: Operation): string | null => commit((current) => {
    const result = applyOperation(current, operation, WITH_REGISTRY);
    return result.ok ? result.lattice : result.reason;
  }, true), [commit]);

  const dispatchAll = useCallback((operations: Operation[]): string | null => commit((current) => {
    const result = applyOperations(current, operations, WITH_REGISTRY);
    return result.ok ? result.lattice : result.reason;
  }), [commit]);

  const replace = useCallback((next: Lattice): string | null => {
    const problems = validateLattice(next);
    if (problems.length) {
      const reason = `that arrangement is not valid: ${problems[0].path} ${problems[0].problem}`;
      setRefusal(reason);
      return reason;
    }
    return commit(() => next);
  }, [commit]);

  const step = useCallback((from: 'past' | 'future') => {
    const open = activeView(liveLibrary.current);
    const source = from === 'past' ? past : future;
    const sink = from === 'past' ? future : past;
    const next = source.current.at(-1);
    if (!open || !next) return;
    source.current.pop();
    sink.current.push(open.lattice);
    updateLibrary((current) => recordActive(current, next));
    noteDepths();
  }, [noteDepths, updateLibrary]);

  const undo = useCallback(() => step('past'), [step]);
  const redo = useCallback(() => step('future'), [step]);

  /** Switching arrangements clears the history: undoing across them would be undoing elsewhere. */
  const forgetHistory = useCallback(() => {
    past.current = [];
    future.current = [];
    noteDepths();
  }, [noteDepths]);

  const open = useCallback((id: string) => {
    forgetHistory();
    updateLibrary((current) => openIn(current, id));
  }, [forgetHistory, updateLibrary]);

  /**
   * Put an arrangement on the shelf as its own, and open it.
   *
   * For trying somebody else's: a package's shipped view, a file, an agent's suggestion. It used
   * to go through `replace`, which overwrites the arrangement you are standing in. That is
   * recoverable by undo and only by undo, and undo is cleared the moment you switch
   * arrangements -- so looking at a package's view and then going to find your own was enough to
   * lose yours for good. Found by doing exactly that, to a real one.
   *
   * The shelf is the right place for it anyway. "Antimatter, as its authors arranged it" is a
   * thing you might want twice; a thing you can keep, rename or throw away is a better answer
   * than a thing that silently stands where yours was.
   */
  const adopt = useCallback((name: string, lattice: Lattice): string | null => {
    const problems = validateLattice(lattice);
    if (problems.length) {
      const reason = `that arrangement is not valid: ${problems[0].path} ${problems[0].problem}`;
      setRefusal(reason);
      return reason;
    }
    forgetHistory();
    updateLibrary((current) => addView(current, name, lattice));
    setRefusal(null);
    return null;
  }, [forgetHistory, updateLibrary]);

  /*
    One step along the shelf.

    Work out the destination from the library the last command wrote. If repeats used the
    last render's library, every press in that batch would land on the same neighbour.
  */
  const flick = useCallback((step: number) => {
    forgetHistory();
    updateLibrary((current) => openIn(current, neighbourView(current, step)));
  }, [forgetHistory, updateLibrary]);

  const saveAs = useCallback((name: string) => {
    forgetHistory();
    updateLibrary((current) => {
      const open = activeView(current);
      return open ? addView(current, name, open.lattice) : current;
    });
  }, [forgetHistory, updateLibrary]);

  const rename = useCallback((id: string, name: string) => {
    updateLibrary((current) => renameIn(current, id, name));
  }, [updateLibrary]);

  const describe = useCallback((id: string, note: string) => {
    updateLibrary((current) => describeView(current, id, note));
  }, [updateLibrary]);

  const remove = useCallback((id: string) => {
    forgetHistory();
    updateLibrary((current) => removeIn(current, id));
  }, [forgetHistory, updateLibrary]);

  const search = useCallback((query: string) => searchViews(library, query), [library]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(library));
      // The pre-shelf key has been read and folded in; leaving it would resurrect a stale page.
      window.localStorage.removeItem(LEGACY_KEY);
    } catch (error) {
      console.warn('[lambda] could not store the arrangements', error);
    }
  }, [library]);

  const store = useMemo<LatticeStore>(() => ({
    lattice, dispatch, dispatchAll, dispatchQuietly, refusal, clearRefusal: () => setRefusal(null),
    undo, redo, canUndo: depths.past > 0, canRedo: depths.future > 0, replace, adopt,
    views: library.views, activeId: library.activeId, open, flick, saveAs, rename, describe,
    remove, search,
  }), [lattice, dispatch, dispatchAll, dispatchQuietly, refusal, undo, redo, depths, replace, adopt, library, open, flick, saveAs, rename, describe, remove, search]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

/** Clears every saved arrangement. Used by "start again" in Lambda's own settings. */
export function forgetStoredLattice(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_KEY);
  } catch { /* nothing to forget */ }
}

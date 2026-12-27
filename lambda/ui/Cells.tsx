/**
 * Drawing a lattice.
 *
 * Every gesture here ends in a `dispatch`, never in local state that the document does not know
 * about. A divider drag is a `resize-split`; moving a molecule in a field is a `move-placement`;
 * a drop from the Reactor is a `place-molecule`. That is what keeps an agent's view of the
 * surface and the surface itself the same thing — LAM-0001.
 *
 * Chrome is per LAM-0002: nothing at rest, controls on hover or focus, no cards.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { honeycombRows } from '../../renderer/src/plugins/WidgetBand';
import {
  type AtomInstance, type Cell, type Molecule, type TileArrangement, isField, isMount, isSplit, isTile,
  atomsOf,
} from '../core/lattice';
import { type DockZone, previewRect, splitFor, zoneFor } from '../core/docking';
import { clampRect, MIN_PLACEMENT_SIZE, type Rect } from '../core/operations';
import { type Snap, snapFor } from '../core/snapping';
import { AboveIcon, BreakApartIcon, RollIcon, CloseIcon, FullScreenIcon } from './icons';
import { flushSync } from 'react-dom';
import { wasEmplaced } from './arrivals';
import { CARD_CHROME, CARD_INSET } from './frame';
import { atomGeneration, atomSpec, registryRevision, renderAtom, subscribeCatalogue } from './registry';
import { useSwapped } from './swapped';
import { attentionFor, attentionRevision, isFlashing, subscribeAttention } from './attention';
import { grouped } from '../core/fences';
import { useLatticeStore } from './lattice-state';

/** The atom id a Reactor drag carries. */
export const ATOM_MIME = 'application/x-lambda-atom';

/**
 * Which region is selected, by context rather than by props.
 *
 * A layout card holds a region, so cells nest inside cards which nest inside cells. Threading the
 * selection down that alternation by hand would mean every card renderer had to carry state it has
 * no interest in, and would have to be re-threaded each time a new kind of container appeared.
 */
interface SelectionValue {
  selected: string | null;
  onSelect(id: string): void;
  /**
   * The card you last touched, wherever it lives.
   *
   * Distinct from `selected`, which is a *region*. A region is where a new piece would go; a
   * card is a thing with properties, connections and a state -- and LAM-0005 asks for one pane
   * that is always about the card you are looking at. Keeping them apart is also what lets you
   * select a region and still see what the card you came from was set to.
   */
  card: string | null;
  onCard(id: string): void;
  /**
   * Whether dragging a card next to another joins them.
   *
   * Off by default, and a mode rather than a constant, because the two gestures want opposite
   * things: placing a card freely means putting it exactly where you let go, and snapping means
   * the surface overriding that. A DAW makes the same choice for the same reason, and puts the
   * switch where you can see its state without hunting.
   */
  snapMode: boolean;
}

/** Where a drag would land: one region, one zone, for the whole surface. */
export interface DockState {
  cell: string;
  zone: DockZone;
}

/** Where a card would join another. Set while dragging, drawn where it would land. */
export interface SnapState extends Snap {
  cell: string;
}

interface ShellValue extends SelectionValue {
  dock: DockState | null;
  setDock(next: DockState | null): void;
  snap: SnapState | null;
  setSnap(next: SnapState | null): void;
}

const SelectionContext = createContext<ShellValue>({
  selected: null, onSelect: () => {}, card: null, onCard: () => {}, snapMode: false,
  dock: null, setDock: () => {}, snap: null, setSnap: () => {},
});

export function SelectionProvider({ value, children }: { value: SelectionValue; children: ReactNode }) {
  const [dock, setDock] = useState<DockState | null>(null);
  const [snap, setSnap] = useState<SnapState | null>(null);
  const shell = { ...value, dock, setDock, snap, setSnap };
  return <SelectionContext.Provider value={shell}>{children}</SelectionContext.Provider>;
}

export const useSelection = (): ShellValue => useContext(SelectionContext);

/**
 * The region under a point, ignoring anything being dragged.
 *
 * `elementsFromPoint` rather than `elementFromPoint`, because the card under the pointer is the
 * one being dragged and would otherwise shadow every region beneath it.
 */
export function cellAt(x: number, y: number, ignore?: Element | null): { id: string; box: DOMRect } | null {
  for (const element of document.elementsFromPoint(x, y)) {
    if (ignore && ignore.contains(element)) continue;
    const region = (element as HTMLElement).closest?.('[data-lam-cell]');
    if (region && !(ignore && ignore.contains(region))) {
      return { id: region.getAttribute('data-lam-cell')!, box: region.getBoundingClientRect() };
    }
  }
  return null;
}

/** Docking a card: divide the region, then move the card into the half it was dropped on. */
export function dockOperations(cell: string, zone: Exclude<DockZone, 'center'>, molecule: string) {
  const landing = `cell-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  const { direction, insert } = splitFor(zone);
  return [
    { kind: 'split-cell' as const, cell, direction, insert, id: landing, as: 'mount' as const },
    { kind: 'move-molecule' as const, molecule, cell: landing },
  ];
}

/** Follow only the initiating pointer and clear the preview on cancellation or unmount. */
function trackPointer(
  event: React.PointerEvent,
  move: (motion: PointerEvent) => void,
  finish: (release?: PointerEvent) => void,
): () => void {
  const target = event.currentTarget;
  const { pointerId } = event;
  const listeners = new AbortController();
  const { signal } = listeners;
  const done = (release?: PointerEvent) => {
    listeners.abort();
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    finish(release);
  };
  const cancel = () => done();
  window.addEventListener('pointermove', (motion) => {
    if (motion.pointerId === pointerId) move(motion);
  }, { signal });
  window.addEventListener('pointerup', (release) => {
    if (release.pointerId === pointerId) done(release);
  }, { signal });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    window.addEventListener(type, (pointer) => {
      if ((pointer as PointerEvent).pointerId === pointerId) cancel();
    }, { signal });
  }
  window.addEventListener('blur', cancel, { signal });
  // The window also handles synthetic input and pointers the element cannot capture.
  try { target.setPointerCapture(pointerId); } catch { /* keep tracking on the window */ }
  return cancel;
}

/** Molecules carry their own drags; a cell only hears about drops it can accept. */
function useDropTarget(cellId: string, accepts: boolean) {
  const { dispatch, dispatchAll } = useLatticeStore();
  const { dock, setDock, snapMode } = useSelection();
  const zone = dock && dock.cell === cellId ? dock.zone : null;

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (!accepts || !event.dataTransfer.types.includes(ATOM_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    // With snap off an atom lands where it is dropped, and no edge lights up on the way there.
    if (!snapMode) {
      if (dock) setDock(null);
      return;
    }
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // The previous answer for this same region is what makes the next one stable.
    const next = zoneFor(box, event.clientX, event.clientY, zone);
    if (!dock || dock.cell !== cellId || dock.zone !== next) setDock({ cell: cellId, zone: next });
  }, [accepts, cellId, dock, zone, setDock, snapMode]);

  const onDrop = useCallback((event: React.DragEvent) => {
    if (!accepts) return;
    const atom = event.dataTransfer.getData(ATOM_MIME);
    if (!atom) return;
    event.preventDefault();
    event.stopPropagation();
    const landing = snapMode ? (zone ?? 'center') : 'center';
    setDock(null);

    const spec = atomSpec(atom);
    const stamp = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    const molecule: Molecule = {
      id: `m-${stamp}`,
      title: spec?.title,
      atoms: [{ id: `a-${stamp}`, atom, props: {} }],
    };

    if (landing !== 'center') {
      // Dropped against an edge: divide the region and put the card in the new half. One step,
      // so a refusal cannot leave a region split for a card that never arrived.
      const cellIdFor = `cell-${stamp}`;
      const { direction, insert } = splitFor(landing);
      dispatchAll([
        { kind: 'split-cell', cell: cellId, direction, insert, id: cellIdFor, as: 'mount' },
        { kind: 'place-molecule', cell: cellIdFor, molecule },
      ]);
      return;
    }

    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const width = spec?.size.width ?? 0.3;
    const height = spec?.size.height ?? 0.3;
    dispatch({
      kind: 'place-molecule',
      cell: cellId,
      molecule,
      at: {
        x: (event.clientX - box.left) / Math.max(box.width, 1) - width / 2,
        y: (event.clientY - box.top) / Math.max(box.height, 1) - height / 2,
        width,
        height,
      },
    });
  }, [accepts, cellId, dispatch, dispatchAll, zone, setDock, snapMode]);

  return {
    zone,
    handlers: {
      onDragOver,
      onDrop,
      onDragLeave: () => { if (dock?.cell === cellId) setDock(null); },
    },
  };
}

/**
 * What a drop would do, drawn before it happens.
 *
 * Seeing the result is the other half of making docking feel right: with a preview nobody has to
 * drop and undo to find out what a gesture meant.
 */
function DockPreview({ zone }: { zone: DockZone }) {
  const rect = previewRect(zone);
  return (
    <div
      className="lam-preview pointer-events-none absolute z-30 transition-all duration-100 ease-out"
      style={{
        left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`, height: `${rect.height * 100}%`,
        background: 'rgb(var(--lam-accent) / 0.12)',
        outline: '1px solid rgb(var(--lam-accent) / 0.8)',
        outlineOffset: '-1px',
      }}
    />
  );
}

/**
 * One molecule, drawn.
 *
 * Measures itself so an atom below its declared minimum is not drawn shrunk: LAM-0002 says a
 * cramped cell shows the name instead, because a gauge at 40 pixels is noise wearing a gauge's
 * clothes.
 */
/**
 * What is being said about this card right now, as a class.
 *
 * Subscribed rather than read once: a notice arrives while the card is already on screen, which
 * is the entire point of it -- something the system learned after the page was drawn.
 */
export function useAttentionClass(molecule: string): string {
  useSyncExternalStore(subscribeAttention, attentionRevision, () => 0);
  const level = attentionFor(molecule);
  const flashing = isFlashing(molecule);
  return `${level === 'alert' ? 'lam-alert' : level === 'notice' ? 'lam-notice' : ''} ${flashing ? 'lam-flashing' : ''}`.trim();
}

export function MoleculeView({ molecule }: { molecule: Molecule }) {
  const attention = useAttentionClass(molecule.id);
  const { onCard } = useSelection();
  /*
    Touching a card makes it the one the properties pane is about (LAM-0005).

    On the capture phase and without stopping anything, exactly like bringing a card to the
    front: noticing which card you touched is a side effect of having touched it, not a
    consumption of the click, so every control inside the card still works.

    Here rather than on `Placed`, because a card is a card in every home. The first wiring of
    bringing-to-front made that mistake and the shipped arrangement -- mounts all the way down --
    was left out of it entirely.
  */
  const touch = () => onCard(molecule.id);
  /*
    Here rather than only on a free-floating card. A molecule in a mount is just as capable of
    having something wrong with it, and the first wiring put this on `Placed` alone -- so the
    shipped Antimatter arrangement, which is mounts all the way down, could not go amber at all.
  */
  /*
    Repaint when the registry changes, so code swapped underneath a card reaches the card.
    `renderAtom` reads the registry at call time and always has, but nothing was asking it to
    look again: an atom could be rebound and the page would go on drawing the old one until some
    unrelated state happened to change. The swap worked and was invisible, which is the worst of
    both. See LAM-0006.
  */
  useSyncExternalStore(subscribeCatalogue, registryRevision, registryRevision);
  const { dispatch } = useLatticeStore();
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A layout card is its region. Rendering it through the same CellView is what makes a dashboard
  // inside a dashboard behave exactly like one at the top level, splitting and all.
  if (molecule.layout) {
    // A layout card is a region wearing a card. What you touch inside it is a card of its own,
    // and that is the one the pane should follow, so this one does not claim the touch.
    return (
      <div ref={frame} data-lam-card={molecule.id} className={`h-full min-h-0 w-full min-w-0 ${attention}`}>
        <CellView cell={molecule.layout} />
      </div>
    );
  }

  const many = atomsOf(molecule).length > 1;
  return (
    <div
      ref={frame}
      /* So a right-click can say which card it landed on without guessing from geometry. */
      data-lam-card={molecule.id}
      className={`flex h-full min-h-0 w-full min-w-0 ${molecule.arrangement === 'columns' ? 'flex-row' : 'flex-col'} ${attention}`}
      onPointerDownCapture={touch}
    >
      {atomsOf(molecule).map((instance) => {
        const spec = atomSpec(instance.atom);
        const minimum = spec?.size.minPixels;
        // Zero means unmeasured — the first paint — and must not read as cramped, or every atom
        // would flash its name before appearing.
        const cramped = !!minimum && box.width > 0
          && (box.width < minimum.width || box.height < minimum.height);
        return (
          <AtomSlot key={instance.id} instance={instance} many={many} cramped={cramped} spec={spec} dispatch={dispatch} />
        );
      })}
    </div>
  );
}

/**
 * One atom inside a molecule.
 *
 * Its own component so that `useSwapped` has somewhere to live -- a hook cannot be called inside
 * a map -- and so each atom reports its own replacement rather than the whole molecule flashing
 * because one of its parts changed.
 */
function AtomSlot({ instance, many, cramped, spec, dispatch }: {
  instance: AtomInstance;
  many: boolean;
  cramped: boolean;
  spec: ReturnType<typeof atomSpec>;
  dispatch: ReturnType<typeof useLatticeStore>['dispatch'];
}) {
  const swapped = useSwapped(atomGeneration(instance.atom));
  return (
          <div
            /*
              The wiring layer finds its connection points by asking the page where each atom is,
              rather than keeping a second copy of the geometry. The layout is already solved --
              by flexbox, by the field's placements, by whatever a split decided -- and a parallel
              model of it would be a second thing to keep right.
            */
            data-atom={instance.id}
            className={`group/atom relative min-h-0 min-w-0 ${many ? 'flex-1' : 'h-full'} overflow-hidden ${swapped ? 'lam-swapped' : ''}`}
          >
            {/*
              A cluster you cannot take apart is a trap, so every atom in one can leave. Only
              shown when there is more than one: a card on its own has nothing to detach from.
            */}
            {many && (
              <button
                type="button"
                className="absolute right-1 top-1 z-20 text-[9px] opacity-0 transition-opacity group-hover/atom:opacity-100 lam-dim hover:text-[rgb(var(--lam-accent))]"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => dispatch({ kind: 'detach-atom', atom: instance.id })}
              >
                detach
              </button>
            )}
            {cramped
              ? (
                <div className="flex h-full flex-col justify-center px-2">
                  <span className="truncate text-[11px] lam-dim">{spec?.title ?? instance.atom}</span>
                </div>
              )
              : renderAtom(instance, false)}
          </div>
  );
}

/** Resize from the bottom left while holding the opposite corner fixed. */
function resizeFromCorner(rect: Rect, dx: number, dy: number): Rect {
  const right = rect.x + rect.width;
  const width = Math.min(right, Math.max(rect.width - dx, MIN_PLACEMENT_SIZE));
  const height = Math.min(1 - rect.y, Math.max(rect.height + dy, MIN_PLACEMENT_SIZE));
  return clampRect({ x: right - width, y: rect.y, width, height });
}

/** A molecule in a field: positioned, draggable by its surface, resizable from the corner. */
function Placed({ molecule, rect, z, cellId, siblings, above, rolled }: {
  molecule: Molecule;
  rect: Rect;
  z: number;
  cellId: string;
  siblings: readonly { id: string; rect: Rect; canSnap: boolean; z: number; above: boolean }[];
  above?: boolean;
  /** Collapsed to its own title: kept, not lost, and one click from coming back. */
  rolled?: boolean;
}) {
  const { activeId, dispatch, dispatchAll, dispatchQuietly } = useLatticeStore();
  const { onCard, onSelect, setDock, setSnap, snapMode } = useSelection();
  const frame = useRef<HTMLDivElement>(null);
  const stopGesture = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => stopGesture.current?.(), [activeId]);

  /*
    Clicking a card puts it in front. What every desktop does, and what this one did not: cards
    could overlap, and the one underneath stayed underneath however many times you clicked it.

    On the capture phase, so it happens before whatever is inside the card handles the click --
    a button in a card still works, and the card still comes forward. Not `stopPropagation`
    anywhere, because raising is not consuming the click; it is a side effect of having touched
    this card at all.

    Quietly, so it is saved without filling the undo stack: a person clicking between two cards
    has not made six edits.
  */
  const front = (event: React.PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return;
    if (!siblings.some((other) => other.above === !!above && other.z > z)) return;
    dispatchQuietly({ kind: 'bring-to-front', molecule: molecule.id });
  };
  const [dragging, setDragging] = useState<'move' | 'resize' | null>(null);
  const [arrival, setArrival] = useState(() => wasEmplaced(molecule.id) ? 'lam-emplacing' : 'lam-arriving');

  const begin = (event: React.PointerEvent, mode: 'move' | 'resize') => {
    if (event.button !== 0 || !event.isPrimary || stopGesture.current) return;
    const element = frame.current;
    const parent = element?.parentElement;
    if (!element || !parent) return;
    const box = parent.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    event.preventDefault();
    event.stopPropagation();
    onSelect(cellId);
    onCard(molecule.id);
    // Removing the arrival class keeps it from replaying when the drag ends.
    setArrival('');
    setDragging(mode);

    const neighbors = snapMode && !molecule.layout && !rolled
      ? siblings.filter((other) => other.id !== molecule.id && other.canSnap)
      : [];
    let landing: DockState | null = null;
    let joining: SnapState | null = null;
    let pending: number | null = null;
    let latest = rect;
    const paint = () => {
      pending = null;
      element.style.transform =
        `translate(${(latest.x - rect.x) * box.width}px, ${(latest.y - rect.y) * box.height}px)`;
      if (mode === 'resize') {
        // The preview has its own properties. Clearing it must leave React's dimensions intact.
        element.style.setProperty('--lam-preview-width', `${latest.width * 100}%`);
        element.style.setProperty('--lam-preview-height', `${latest.height * 100}%`);
      }
    };
    const update = (motion: PointerEvent) => {
      const dx = (motion.clientX - startX) / Math.max(box.width, 1);
      const dy = (motion.clientY - startY) / Math.max(box.height, 1);
      if (mode === 'resize') {
        latest = resizeFromCorner(rect, dx, dy);
        return;
      }

      latest = clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy });
      if (!snapMode) return;

      const moved = dx !== 0 || dy !== 0;
      const near = moved ? snapFor(latest, neighbors, box) : null;
      const under = moved && !near ? cellAt(motion.clientX, motion.clientY, element) : null;
      joining = near ? { ...near, cell: cellId } : null;
      setSnap(joining);
      const previous = landing?.cell === under?.id ? landing?.zone ?? null : null;
      const zone = under ? zoneFor(under.box, motion.clientX, motion.clientY, previous) : null;
      const next = under && zone && zone !== 'center' ? { cell: under.id, zone } : null;
      if (landing?.cell !== next?.cell || landing?.zone !== next?.zone) setDock(next);
      landing = next;
    };
    const move = (motion: PointerEvent) => {
      update(motion);
      if (pending === null) pending = window.requestAnimationFrame(paint);
    };

    stopGesture.current = trackPointer(event, move, (release) => {
      stopGesture.current = null;
      if (pending !== null) window.cancelAnimationFrame(pending);
      if (release) {
        // Pointerup can land somewhere the browser never reported through pointermove.
        update(release);
        const moved = latest.x !== rect.x || latest.y !== rect.y
          || latest.width !== rect.width || latest.height !== rect.height;
        if (joining || landing || moved) {
          flushSync(() => {
            if (joining) {
              dispatchAll([
                {
                  kind: 'merge-molecules', source: molecule.id, target: joining.target,
                  arrangement: joining.arrangement, before: joining.side === 'left' || joining.side === 'above',
                },
                { kind: 'move-placement', molecule: joining.target, at: joining.union },
              ]);
            } else if (landing && landing.zone !== 'center') {
              dispatchAll(dockOperations(landing.cell, landing.zone, molecule.id));
            } else {
              dispatch({
                kind: 'move-placement', molecule: molecule.id,
                at: mode === 'move' ? { x: latest.x, y: latest.y }
                  : { x: latest.x, width: latest.width, height: latest.height },
              });
            }
          });
        }
      }

      // Commit the final rectangle before dropping the preview, then restore transitions.
      element.style.transform = '';
      element.style.removeProperty('--lam-preview-width');
      element.style.removeProperty('--lam-preview-height');
      setDock(null);
      setSnap(null);
      window.requestAnimationFrame(() => {
        if (frame.current && !stopGesture.current) setDragging(null);
      });
    });
  };

  const resizeWithKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || stopGesture.current) return;
    const step = 16;
    let dx = 0;
    let dy = 0;
    switch (event.key) {
      case 'ArrowLeft': dx = -step; break;
      case 'ArrowRight': dx = step; break;
      case 'ArrowUp': dy = -step; break;
      case 'ArrowDown': dy = step; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    const box = frame.current?.parentElement?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    const next = resizeFromCorner(rect, dx / box.width, dy / box.height);
    if (next.width === rect.width && next.height === rect.height) return;
    onSelect(cellId);
    onCard(molecule.id);
    dispatch({ kind: 'move-placement', molecule: molecule.id,
      at: { x: next.x, width: next.width, height: next.height } });
  };

  return (
    <div
      ref={frame}
      // Settling is suppressed while the pointer owns the card: a drag that is interpolated is a
      // drag that lags, and that is the one place motion would be lying rather than explaining.
      data-floating="true"
      data-lam-card-frame={molecule.id}
      data-preview-occluder="stacked"
      data-lam-resizing={dragging === 'resize' ? '' : undefined}
      onPointerDownCapture={front}
      /* A column, so the strip the card keeps for itself takes its space out of the content's
         rather than sitting on top of it. See CARD_CHROME. */
      /* `lam-dragging` so the whole card wears the held cursor, not only the strip you grabbed. */
      className={`lam-cell group absolute flex min-h-0 min-w-0 flex-col ${arrival} ${dragging ? 'lam-dragging' : 'lam-settling'} ${rolled ? 'lam-rolled' : ''}`}
      style={{
        left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
        width: `var(--lam-preview-width, ${rect.width * 100}%)`, zIndex: z,
        /*
          Rolled keeps its place and its width and gives up only its height, so unrolling puts it
          back exactly where it was without anything having to be remembered -- the same trick
          the stage uses. A card that moved when you rolled it would make rolling a decision.
        */
        height: rolled ? undefined : `var(--lam-preview-height, ${rect.height * 100}%)`,
      }}
    >
      {/*
        Inside the card, not floating above it. A strip of controls hovering outside a rectangle
        is a title bar, whatever it is called, and a title bar is the last piece of the window
        that was still here. The atom's own controls sit on the left of this row and the card's
        on the right, so there is one row of controls rather than the application's and the
        system's competing for the same edge.

        In flow rather than over the content, and the same height on every card. Invisible until
        the pointer arrives, so at rest it reads as the card breathing at the top rather than as
        a bar -- but the space is always reserved, which is what makes the card grabbable when
        what it holds paints to its own edges.
      */}
      <div
        /*
          Taking hold of a card by its handle is touching that card, and until the handle had
          space of its own nobody could: `touch` is on the card's contents, and the strip is not
          its contents. So the one gesture that is unambiguously about a card -- grabbing it --
          was the one that did not tell the pane which card you meant.
        */
        onPointerDownCapture={() => onCard(molecule.id)}
        className="lam-chrome relative z-20 flex shrink-0 items-center gap-2 px-1.5 text-[10px] lam-dim"
        style={{ height: CARD_CHROME }}
      >
        <span
          className="cursor-move touch-none select-none truncate"
          onPointerDown={(event) => begin(event, 'move')}
        >
          {molecule.title ?? molecule.id}
        </span>
        <button
          type="button"
          title={rolled ? 'Unroll' : 'Roll up'}
          aria-label={rolled ? 'Unroll' : 'Roll up'}
          aria-pressed={!!rolled}
          className="ml-auto hover:text-[rgb(var(--lam-accent))]"
          style={{ color: rolled ? 'rgb(var(--lam-accent))' : undefined }}
          onClick={() => dispatch({ kind: 'roll', molecule: molecule.id, rolled: !rolled })}
        >
          <RollIcon rolled={!!rolled} />
        </button>
        <button
          type="button"
          title="Keep this card above anything full screen"
          aria-label="Keep above"
          aria-pressed={!!above}
          className="hover:text-[rgb(var(--lam-accent))]"
          style={{ color: above ? 'rgb(var(--lam-accent))' : undefined }}
          onClick={() => dispatch({ kind: 'raise-card', molecule: molecule.id, above: !above })}
        >
          <AboveIcon />
        </button>
        {/*
          Only on a card that holds a region, which is the only kind with pieces to give back.

          Cards could be snapped together and never taken apart, so a page assembled into one
          card was a page you could not get back -- the gesture had one direction. It sits
          beside full screen because the two are the same question asked in opposite directions:
          the application as one thing, or the desk it was made of.
        */}
        {molecule.layout && (
          <button
            type="button"
            title="Break apart: put the pieces back on the page"
            aria-label="Break apart"
            className="hover:text-[rgb(var(--lam-accent))]"
            onClick={() => dispatch({ kind: 'break-molecule', molecule: molecule.id })}
          >
            <BreakApartIcon />
          </button>
        )}
        <button
          type="button"
          title="Full screen"
          aria-label="Full screen"
          className="hover:text-[rgb(var(--lam-accent))]"
          onClick={() => dispatch({ kind: 'stage-molecule', molecule: molecule.id })}
        >
          <FullScreenIcon />
        </button>
        <button
          type="button"
          title="Remove this card"
          aria-label="Remove"
          className="hover:text-[rgb(var(--lam-accent))]"
          onClick={() => dispatch({ kind: 'remove-molecule', molecule: molecule.id })}
        >
          <CloseIcon />
        </button>
      </div>
      {/*
        A rolled card does not render its contents at all, rather than hiding them.

        Hiding would keep the atom alive -- its timers running, its subscriptions live, a game
        still drawing -- which is the opposite of what somebody rolling a card up is asking for.
        What comes back when it unrolls is a fresh mount, which is the honest trade and the
        reason roll-up is offered for cards rather than for anything mid-task.
      */}
      {!rolled && (
        <div className="relative min-h-0 min-w-0 flex-1" style={{ padding: CARD_INSET }}>
          <div className="h-full min-h-0 w-full min-w-0 overflow-hidden">
            <MoleculeView molecule={molecule} />
          </div>
        </div>
      )}
      {!rolled && (
        <button
          type="button"
          className="lam-resize-card absolute bottom-0 left-0 z-10 h-4 w-4"
          title="Resize card by dragging or using the arrow keys"
          aria-label={`Resize ${molecule.title ?? molecule.id}`}
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
          onPointerDown={(event) => begin(event, 'resize')}
          onKeyDown={resizeWithKey}
        />
      )}
    </div>
  );
}

const ARRANGEMENT_CLASS: Record<Exclude<TileArrangement, 'hex'>, string> = {
  stack: 'flex flex-col gap-px',
  columns: 'flex flex-row gap-px',
  grid: 'grid gap-px',
};

function TileContents({ cell }: { cell: Extract<Cell, { kind: 'tile' }> }) {
  /*
    The order is derived here rather than stored, so a region with a rule is tidy after the next
    thing lands in it without anybody acting. A tidy-up button would leave the arrangement only
    as good as how recently it was pressed.
  */
  const order = grouped(cell.contents, cell.rule);
  const contents = order.flatMap((group) => group.contents);
  const headings = order.length > 1;

  if (cell.arrangement === 'hex') {
    // Reuses the plugin band's honeycomb, so the two surfaces tile identically rather than
    // approximately. A honeycomb only reads as one when every cell matches.
    const rows = honeycombRows(contents.length, 3);
    let taken = 0;
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col items-center overflow-auto py-1">
        {rows.map((count, row) => {
          const slice = contents.slice(taken, taken + count);
          taken += count;
          return (
            <div key={row} className="flex justify-center" style={{ marginTop: row ? '-14px' : 0 }}>
              {slice.map((molecule) => (
                <div
                  key={molecule.id}
                  className="lam-cell group relative mx-[1px] h-[108px] w-[124px] shrink-0 overflow-hidden"
                  style={{ clipPath: 'polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)' }}
                >
                  <MoleculeView molecule={molecule} />
                </div>
              ))}
            </div>
          );
        })}
      </div>
    );
  }

  const columns = cell.arrangement === 'grid'
    ? { gridTemplateColumns: `repeat(${Math.ceil(Math.sqrt(Math.max(contents.length, 1)))}, minmax(0, 1fr))` }
    : undefined;

  /*
    Headings are a reading aid, not structure, so they are rendered as rows in the same flow
    rather than as nested regions. A fence inside a fence has its own frame, its own roll-up and
    its own rule, and then somebody is maintaining a hierarchy they never asked for.
  */
  if (headings) {
    /* `hex` returned above, so what is left is one of the three the class map covers. */
    const flow = ARRANGEMENT_CLASS[cell.arrangement as Exclude<typeof cell.arrangement, 'hex'>];
    return (
      <div className="h-full min-h-0 min-w-0 overflow-auto">
        {order.map((group) => (
          <section key={group.heading}>
            <h4 className="px-1.5 pb-0.5 pt-1.5 text-[9px] uppercase tracking-wider lam-dim">{group.heading}</h4>
            <div className={flow} style={columns}>
              {group.contents.map((molecule) => (
                <div key={molecule.id} className="lam-cell group relative min-h-0 min-w-0 flex-1 overflow-hidden">
                  <MoleculeView molecule={molecule} />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className={`h-full min-h-0 min-w-0 overflow-auto ${ARRANGEMENT_CLASS[cell.arrangement]}`} style={columns}>
      {contents.map((molecule) => (
        <div key={molecule.id} className="lam-cell group relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <MoleculeView molecule={molecule} />
        </div>
      ))}
    </div>
  );
}

/** Quiet field with its affordance at the centre. Not a dashed box labelled "empty". */
function Vacant({ hint }: { hint: string }) {
  return (
    <div className="flex h-full w-full select-none items-center justify-center">
      <span className="text-[11px] lam-dim">{hint}</span>
    </div>
  );
}

/** The shape two cards will make once they are one. Drawn before the drop, like the dock preview. */
function SnapPreview({ union }: { union: { x: number; y: number; width: number; height: number } }) {
  return (
    <div
      className="lam-preview pointer-events-none absolute z-40 transition-all duration-75 ease-out"
      style={{
        left: `${union.x * 100}%`, top: `${union.y * 100}%`,
        width: `${union.width * 100}%`, height: `${union.height * 100}%`,
        outline: '1px solid rgb(var(--lam-accent) / 0.9)',
        outlineOffset: '2px',
        background: 'rgb(var(--lam-accent) / 0.06)',
      }}
    />
  );
}

export function CellView({ cell }: { cell: Cell }) {
  const { selected, onSelect, snap } = useSelection();
  const { lattice } = useLatticeStore();
  // A staged card is drawn by the stage, so the page leaves a hole where it was. Rendering it in
  // both places would mean two of it -- and for a card holding a buffer, two running programs.
  const staged = lattice.stage?.molecules ?? [];
  // Every card in this field, as the snap maths wants them. Cheap, and only a field has any.
  const siblings = isField(cell)
    ? cell.placements.filter((placement) => !staged.includes(placement.molecule.id) && !placement.cleared).map((placement) => ({
        id: placement.molecule.id,
        canSnap: !placement.molecule.layout && !placement.rolled,
        above: placement.above === true,
        z: placement.above ? 60 + placement.z : placement.z,
        rect: { x: placement.x, y: placement.y, width: placement.width, height: placement.height },
      }))
    : [];
  const accepts = !isSplit(cell);
  const { zone, handlers } = useDropTarget(cell.id, accepts);

  if (isSplit(cell)) return <SplitView cell={cell} />;

  const isSelected = selected === cell.id;
  return (
    <div
      data-lam-cell={cell.id}
      className={`lam-cell relative h-full min-h-0 w-full min-w-0 ${isSelected ? 'lam-selected' : ''}`}
      onMouseDown={() => onSelect(cell.id)}
      {...handlers}
    >
      {zone && <DockPreview zone={zone} />}
      {isMount(cell) && (cell.molecule
        ? <MoleculeView molecule={cell.molecule} />
        : <Vacant hint="drop an atom here" />)}
      {isTile(cell) && (cell.contents.length
        ? <TileContents cell={cell} />
        : <Vacant hint={`${cell.arrangement} — drop an atom here`} />)}
      {isField(cell) && (
        <div className="relative h-full w-full">
          {cell.placements.length === 0 && <Vacant hint="open field — drop an atom anywhere" />}
          {cell.placements
            .filter((placement) => !staged.includes(placement.molecule.id) && !placement.cleared)
            .map((placement) => (
              <Placed
                key={placement.molecule.id}
                molecule={placement.molecule}
                rect={{ x: placement.x, y: placement.y, width: placement.width, height: placement.height }}
                z={placement.above ? 60 + placement.z : placement.z}
                above={placement.above}
                rolled={placement.rolled === true}
                cellId={cell.id}
                siblings={siblings}
              />
            ))}
          {snap && snap.cell === cell.id && <SnapPreview union={snap.union} />}
        </div>
      )}
    </div>
  );
}

function SplitView({ cell }: { cell: Extract<Cell, { kind: 'split' }> }) {
  const { activeId, dispatch } = useLatticeStore();
  const frame = useRef<HTMLDivElement>(null);
  const stopGesture = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => stopGesture.current?.(), [activeId]);
  const row = cell.direction === 'row';

  const drag = (index: number) => (event: React.PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || stopGesture.current) return;
    const panes = frame.current?.querySelectorAll<HTMLElement>(':scope > * > [data-lam-split-pane]');
    const previousPane = panes?.[index];
    const nextPane = panes?.[index + 1];
    if (!panes || !previousPane || !nextPane) return;
    const total = Array.from(panes).reduce((sum, pane) => {
      const box = pane.getBoundingClientRect();
      return sum + (row ? box.width : box.height);
    }, 0);
    const start = row ? event.clientX : event.clientY;
    const before = cell.children[index].fraction;
    const after = cell.children[index + 1].fraction;
    const minDelta = Math.min(before, 0.05) - before;
    const maxDelta = after - Math.min(after, 0.05);
    const deltaAt = (motion: PointerEvent) => Math.max(minDelta, Math.min(maxDelta,
      ((row ? motion.clientX : motion.clientY) - start) / Math.max(total, 1)));
    event.preventDefault();
    event.stopPropagation();

    const move = (motion: PointerEvent) => {
      const delta = deltaAt(motion);
      previousPane.style.setProperty('--lam-preview-grow', String(before + delta));
      nextPane.style.setProperty('--lam-preview-grow', String(after - delta));
    };
    stopGesture.current = trackPointer(event, move, (release) => {
      stopGesture.current = null;
      const delta = release ? deltaAt(release) : 0;
      if (delta !== 0) {
        const fractions = cell.children.map((child) => child.fraction);
        fractions[index] = before + delta;
        fractions[index + 1] = after - delta;
        flushSync(() => dispatch({ kind: 'resize-split', cell: cell.id, fractions }));
      }
      previousPane.style.removeProperty('--lam-preview-grow');
      nextPane.style.removeProperty('--lam-preview-grow');
    });
  };

  return (
    <div ref={frame} className={`flex h-full min-h-0 w-full min-w-0 ${row ? 'flex-row' : 'flex-col'}`}>
      {cell.children.map((child, index) => (
        <div key={child.cell.id} className="contents">
          <div data-lam-split-pane className="min-h-0 min-w-0" style={{ flex: `var(--lam-preview-grow, ${child.fraction}) 1 0%` }}>
            <CellView cell={child.cell} />
          </div>
          {index < cell.children.length - 1 && (
            <div
              role="separator"
              aria-orientation={row ? 'vertical' : 'horizontal'}
              className={`lam-divider touch-none shrink-0 ${row ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize'}`}
              style={row ? { width: '3px' } : { height: '3px' }}
              onPointerDown={drag(index)}
            />
          )}
        </div>
      ))}
    </div>
  );
}

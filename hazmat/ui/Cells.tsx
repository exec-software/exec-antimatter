/**
 * Drawing a lattice.
 *
 * Every gesture here ends in a `dispatch`, never in local state that the document does not know
 * about. A divider drag is a `resize-split`; moving a molecule in a field is a `move-placement`;
 * a drop from the Reactor is a `place-molecule`. That is what keeps an agent's view of the
 * surface and the surface itself the same thing — HAZ-0001.
 *
 * Chrome is per HAZ-0002: nothing at rest, controls on hover or focus, no cards.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { honeycombRows } from '../../renderer/src/plugins/WidgetBand';
import {
  type Cell, type Molecule, type TileArrangement, isField, isMount, isSplit, isTile,
} from '../core/lattice';
import { type DockZone, previewRect, splitFor, zoneFor } from '../core/docking';
import { atomSpec, renderAtom } from './registry';
import { useLatticeStore } from './lattice-state';

/** The atom id a Reactor drag carries. */
export const ATOM_MIME = 'application/x-hazmat-atom';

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
}

/** Where a drag would land: one region, one zone, for the whole surface. */
export interface DockState {
  cell: string;
  zone: DockZone;
}

interface ShellValue extends SelectionValue {
  dock: DockState | null;
  setDock(next: DockState | null): void;
}

const SelectionContext = createContext<ShellValue>({
  selected: null, onSelect: () => {}, dock: null, setDock: () => {},
});

export function SelectionProvider({ value, children }: { value: SelectionValue; children: ReactNode }) {
  const [dock, setDock] = useState<DockState | null>(null);
  const shell = { ...value, dock, setDock };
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
    const region = (element as HTMLElement).closest?.('[data-haz-cell]');
    if (region && !(ignore && ignore.contains(region))) {
      return { id: region.getAttribute('data-haz-cell')!, box: region.getBoundingClientRect() };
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

/** Molecules carry their own drags; a cell only hears about drops it can accept. */
function useDropTarget(cellId: string, accepts: boolean) {
  const { dispatch, dispatchAll } = useLatticeStore();
  const { dock, setDock } = useSelection();
  const zone = dock && dock.cell === cellId ? dock.zone : null;

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (!accepts || !event.dataTransfer.types.includes(ATOM_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // The previous answer for this same region is what makes the next one stable.
    const next = zoneFor(box, event.clientX, event.clientY, zone);
    if (!dock || dock.cell !== cellId || dock.zone !== next) setDock({ cell: cellId, zone: next });
  }, [accepts, cellId, dock, zone, setDock]);

  const onDrop = useCallback((event: React.DragEvent) => {
    if (!accepts) return;
    const atom = event.dataTransfer.getData(ATOM_MIME);
    if (!atom) return;
    event.preventDefault();
    event.stopPropagation();
    const landing = zone ?? 'center';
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
  }, [accepts, cellId, dispatch, dispatchAll, zone, setDock]);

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
      className="pointer-events-none absolute z-30 transition-all duration-100 ease-out"
      style={{
        left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`, height: `${rect.height * 100}%`,
        background: 'rgb(var(--haz-accent) / 0.12)',
        outline: '1px solid rgb(var(--haz-accent) / 0.8)',
        outlineOffset: '-1px',
      }}
    />
  );
}

/**
 * One molecule, drawn.
 *
 * Measures itself so an atom below its declared minimum is not drawn shrunk: HAZ-0002 says a
 * cramped cell shows the name instead, because a gauge at 40 pixels is noise wearing a gauge's
 * clothes.
 */
export function MoleculeView({ molecule }: { molecule: Molecule }) {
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
    return (
      <div ref={frame} className="h-full min-h-0 w-full min-w-0">
        <CellView cell={molecule.layout} />
      </div>
    );
  }

  const many = molecule.atoms.length > 1;
  return (
    <div ref={frame} className="flex h-full min-h-0 w-full min-w-0 flex-col">
      {molecule.atoms.map((instance) => {
        const spec = atomSpec(instance.atom);
        const minimum = spec?.size.minPixels;
        // Zero means unmeasured — the first paint — and must not read as cramped, or every atom
        // would flash its name before appearing.
        const cramped = !!minimum && box.width > 0
          && (box.width < minimum.width || box.height < minimum.height);
        return (
          <div key={instance.id} className={`min-h-0 min-w-0 ${many ? 'flex-1' : 'h-full'} overflow-hidden`}>
            {cramped
              ? (
                <div className="flex h-full flex-col justify-center px-2">
                  <span className="truncate text-[11px] haz-dim">{spec?.title ?? instance.atom}</span>
                </div>
              )
              : renderAtom(instance, false)}
          </div>
        );
      })}
    </div>
  );
}

/** A molecule in a field: positioned, draggable by its surface, resizable from the corner. */
function Placed({ molecule, rect, z }: {
  molecule: Molecule; rect: { x: number; y: number; width: number; height: number }; z: number;
}) {
  const { dispatch, dispatchAll } = useLatticeStore();
  const { setDock } = useSelection();
  const frame = useRef<HTMLDivElement>(null);
  const landing = useRef<DockState | null>(null);

  const begin = (event: React.PointerEvent, mode: 'move' | 'resize') => {
    // Only a plain primary drag on the frame itself, so a control inside the atom still works.
    if (event.button !== 0) return;
    const parent = frame.current?.parentElement;
    if (!parent) return;
    const box = parent.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...rect };
    event.stopPropagation();
    // Capture is an optimisation, not a requirement: the drag is tracked on window either way,
    // and a pointer id the element never saw makes this throw.
    try { (event.target as HTMLElement).setPointerCapture?.(event.pointerId); } catch { /* fine */ }

    const move = (motion: PointerEvent) => {
      const dx = (motion.clientX - startX) / Math.max(box.width, 1);
      const dy = (motion.clientY - startY) / Math.max(box.height, 1);
      dispatch(mode === 'move'
        ? { kind: 'move-placement', molecule: molecule.id, at: { x: origin.x + dx, y: origin.y + dy } }
        : {
            kind: 'move-placement', molecule: molecule.id,
            at: { width: origin.width + dx, height: origin.height + dy },
          });

      if (mode !== 'move') return;
      /*
       * Dragging a card against the edge of any region offers to dock it there, which is how a
       * page becomes a grid. Free placement in the middle of a field is untouched, and the
       * preview is what keeps the two from being confused: an edge drop is never a surprise,
       * because the shape it would make is already on screen before the button comes up.
       */
      const under = cellAt(motion.clientX, motion.clientY, frame.current);
      if (!under) {
        landing.current = null;
        setDock(null);
        return;
      }
      const previous = landing.current?.cell === under.id ? landing.current.zone : null;
      const zone = zoneFor(under.box, motion.clientX, motion.clientY, previous);
      const next = { cell: under.id, zone };
      landing.current = next;
      setDock(next);
    };
    const done = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      const target = landing.current;
      landing.current = null;
      setDock(null);
      if (mode === 'move' && target && target.zone !== 'center') {
        dispatchAll(dockOperations(target.cell, target.zone, molecule.id));
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
  };

  return (
    <div
      ref={frame}
      className="haz-cell group absolute min-h-0 min-w-0"
      style={{
        left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`, height: `${rect.height * 100}%`, zIndex: z,
      }}
    >
      <div className="haz-chrome absolute -top-5 left-0 right-0 flex items-center gap-2 text-[10px] haz-dim">
        <span
          className="cursor-move truncate"
          onPointerDown={(event) => begin(event, 'move')}
        >
          {molecule.title ?? molecule.id}
        </span>
        <button
          type="button"
          className="ml-auto hover:text-[rgb(var(--haz-accent))]"
          onClick={() => dispatch({ kind: 'focus-molecule', molecule: molecule.id })}
        >
          full screen
        </button>
        <button
          type="button"
          className="hover:text-[rgb(var(--haz-accent))]"
          onClick={() => dispatch({ kind: 'remove-molecule', molecule: molecule.id })}
        >
          remove
        </button>
      </div>
      <MoleculeView molecule={molecule} />
      <span
        className="haz-chrome absolute bottom-0 right-0 h-3 w-3 cursor-se-resize"
        style={{ borderRight: '1px solid rgb(var(--haz-line))', borderBottom: '1px solid rgb(var(--haz-line))' }}
        onPointerDown={(event) => begin(event, 'resize')}
      />
    </div>
  );
}

const ARRANGEMENT_CLASS: Record<Exclude<TileArrangement, 'hex'>, string> = {
  stack: 'flex flex-col gap-px',
  columns: 'flex flex-row gap-px',
  grid: 'grid gap-px',
};

function TileContents({ cell }: { cell: Extract<Cell, { kind: 'tile' }> }) {
  if (cell.arrangement === 'hex') {
    // Reuses the plugin band's honeycomb, so the two surfaces tile identically rather than
    // approximately. A honeycomb only reads as one when every cell matches.
    const rows = honeycombRows(cell.contents.length, 3);
    let taken = 0;
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col items-center overflow-auto py-1">
        {rows.map((count, row) => {
          const slice = cell.contents.slice(taken, taken + count);
          taken += count;
          return (
            <div key={row} className="flex justify-center" style={{ marginTop: row ? '-14px' : 0 }}>
              {slice.map((molecule) => (
                <div
                  key={molecule.id}
                  className="haz-cell group relative mx-[1px] h-[108px] w-[124px] shrink-0 overflow-hidden"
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
    ? { gridTemplateColumns: `repeat(${Math.ceil(Math.sqrt(Math.max(cell.contents.length, 1)))}, minmax(0, 1fr))` }
    : undefined;

  return (
    <div className={`h-full min-h-0 min-w-0 overflow-auto ${ARRANGEMENT_CLASS[cell.arrangement]}`} style={columns}>
      {cell.contents.map((molecule) => (
        <div key={molecule.id} className="haz-cell group relative min-h-0 min-w-0 flex-1 overflow-hidden">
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
      <span className="text-[11px] haz-dim">{hint}</span>
    </div>
  );
}

export function CellView({ cell }: { cell: Cell }) {
  const { selected, onSelect } = useSelection();
  const accepts = !isSplit(cell);
  const { zone, handlers } = useDropTarget(cell.id, accepts);

  if (isSplit(cell)) return <SplitView cell={cell} />;

  const isSelected = selected === cell.id;
  return (
    <div
      data-haz-cell={cell.id}
      className={`haz-cell relative h-full min-h-0 w-full min-w-0 ${isSelected ? 'haz-selected' : ''}`}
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
          {cell.placements.map((placement) => (
            <Placed
              key={placement.molecule.id}
              molecule={placement.molecule}
              rect={{ x: placement.x, y: placement.y, width: placement.width, height: placement.height }}
              z={placement.z}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SplitView({ cell }: { cell: Extract<Cell, { kind: 'split' }> }) {
  const { dispatch } = useLatticeStore();
  const frame = useRef<HTMLDivElement>(null);
  const row = cell.direction === 'row';

  const drag = (index: number) => (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    const total = row ? box.width : box.height;
    const start = row ? event.clientX : event.clientY;
    const before = cell.children[index].fraction;
    const after = cell.children[index + 1].fraction;
    event.preventDefault();

    const move = (motion: PointerEvent) => {
      const delta = ((row ? motion.clientX : motion.clientY) - start) / Math.max(total, 1);
      // A divider only moves the two panes it sits between; the rest of the split holds still,
      // which is what someone dragging one edge expects.
      const fractions = cell.children.map((child) => child.fraction);
      fractions[index] = Math.max(before + delta, 0.05);
      fractions[index + 1] = Math.max(after - delta, 0.05);
      dispatch({ kind: 'resize-split', cell: cell.id, fractions });
    };
    const done = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
  };

  return (
    <div ref={frame} className={`flex h-full min-h-0 w-full min-w-0 ${row ? 'flex-row' : 'flex-col'}`}>
      {cell.children.map((child, index) => (
        <div key={child.cell.id} className="contents">
          <div className="min-h-0 min-w-0" style={{ flex: `${child.fraction} 1 0%` }}>
            <CellView cell={child.cell} />
          </div>
          {index < cell.children.length - 1 && (
            <div
              role="separator"
              aria-orientation={row ? 'vertical' : 'horizontal'}
              className={`haz-divider shrink-0 ${row ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize'}`}
              style={row ? { width: '3px' } : { height: '3px' }}
              onPointerDown={drag(index)}
            />
          )}
        </div>
      ))}
    </div>
  );
}

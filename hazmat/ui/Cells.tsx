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
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { honeycombRows } from '../../renderer/src/plugins/WidgetBand';
import {
  type Cell, type Molecule, type TileArrangement, isField, isMount, isSplit, isTile,
} from '../core/lattice';
import { atomSpec, renderAtom } from './registry';
import { useLatticeStore } from './lattice-state';

/** The atom id a Reactor drag carries. */
export const ATOM_MIME = 'application/x-hazmat-atom';

interface CellProps {
  cell: Cell;
  selected: string | null;
  onSelect(id: string): void;
}

/** Molecules carry their own drags; a cell only hears about drops it can accept. */
function useDropTarget(cellId: string, accepts: boolean) {
  const { dispatch } = useLatticeStore();
  const [over, setOver] = useState(false);

  const onDragOver = useCallback((event: React.DragEvent) => {
    if (!accepts || !event.dataTransfer.types.includes(ATOM_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setOver(true);
  }, [accepts]);

  const onDrop = useCallback((event: React.DragEvent) => {
    if (!accepts) return;
    const atom = event.dataTransfer.getData(ATOM_MIME);
    if (!atom) return;
    event.preventDefault();
    event.stopPropagation();
    setOver(false);

    const spec = atomSpec(atom);
    const stamp = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    const molecule: Molecule = {
      id: `m-${stamp}`,
      title: spec?.title,
      atoms: [{ id: `a-${stamp}`, atom, props: {} }],
    };
    // A drop into a field lands where it was dropped, as a fraction of the cell.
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
  }, [accepts, cellId, dispatch]);

  return {
    over,
    handlers: { onDragOver, onDrop, onDragLeave: () => setOver(false) },
  };
}

/**
 * One molecule, drawn.
 *
 * Measures itself so an atom below its declared minimum is not drawn shrunk: HAZ-0002 says a
 * cramped cell shows the name instead, because a gauge at 40 pixels is noise wearing a gauge's
 * clothes.
 */
function MoleculeView({ molecule }: { molecule: Molecule }) {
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
  const { dispatch } = useLatticeStore();
  const frame = useRef<HTMLDivElement>(null);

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
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);

    const move = (motion: PointerEvent) => {
      const dx = (motion.clientX - startX) / Math.max(box.width, 1);
      const dy = (motion.clientY - startY) / Math.max(box.height, 1);
      dispatch(mode === 'move'
        ? { kind: 'move-placement', molecule: molecule.id, at: { x: origin.x + dx, y: origin.y + dy } }
        : {
            kind: 'move-placement', molecule: molecule.id,
            at: { width: origin.width + dx, height: origin.height + dy },
          });
    };
    const done = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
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

export function CellView({ cell, selected, onSelect }: CellProps) {
  const accepts = !isSplit(cell);
  const { over, handlers } = useDropTarget(cell.id, accepts);

  if (isSplit(cell)) return <SplitView cell={cell} selected={selected} onSelect={onSelect} />;

  const isSelected = selected === cell.id;
  return (
    <div
      className={`haz-cell relative h-full min-h-0 w-full min-w-0 ${over ? 'haz-drop' : ''} ${isSelected ? 'haz-selected' : ''}`}
      onMouseDown={() => onSelect(cell.id)}
      {...handlers}
    >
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

function SplitView({ cell, selected, onSelect }: {
  cell: Extract<Cell, { kind: 'split' }>; selected: string | null; onSelect(id: string): void;
}) {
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
            <CellView cell={child.cell} selected={selected} onSelect={onSelect} />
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

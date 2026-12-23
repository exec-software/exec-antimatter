/**
 * An arrangement, drawn small.
 *
 * Components only -- see LAM-0006.
 *
 * A schematic rather than a live miniature. Rendering a dozen real surfaces to make a dozen
 * thumbnails would cost more than the whole interface, and the drawing is actually better at the
 * job: what you are recognising is the arrangement, not the text inside it.
 *
 * Its own file because two things draw it now -- the overview you browse and the switcher that
 * flashes as you flick past. A second copy would be the same picture free to drift, and the
 * whole premise is that you recognise an arrangement by its shape, so the two had better be the
 * same shape.
 */
import { type Cell, isField, isMount, isSplit, isTile } from '../core/lattice';

/** One leaf: a card, as a thin rectangle. */
function Leaf({ style }: { style?: React.CSSProperties }) {
  return (
    <div
      className="absolute"
      style={{
        border: '1px solid rgb(var(--lam-line) / 0.55)',
        background: 'rgb(var(--lam-line) / 0.1)',
        ...style,
      }}
    />
  );
}

export function Schematic({ cell }: { cell: Cell }) {
  if (isSplit(cell)) {
    return (
      <div className={`flex h-full w-full ${cell.direction === 'row' ? 'flex-row' : 'flex-col'}`} style={{ gap: 2 }}>
        {cell.children.map((child) => (
          <div key={child.cell.id} className="relative" style={{ flex: `${child.fraction} 1 0%` }}>
            <Schematic cell={child.cell} />
          </div>
        ))}
      </div>
    );
  }

  if (isField(cell)) {
    return (
      <div className="relative h-full w-full">
        {cell.placements.map((placement) => (
          <Leaf
            key={placement.molecule.id}
            style={{
              left: `${placement.x * 100}%`, top: `${placement.y * 100}%`,
              width: `${placement.width * 100}%`, height: `${placement.height * 100}%`,
            }}
          />
        ))}
      </div>
    );
  }

  if (isTile(cell)) {
    const columns = cell.arrangement === 'columns'
      ? cell.contents.length
      : Math.ceil(Math.sqrt(Math.max(cell.contents.length, 1)));
    return (
      <div
        className="grid h-full w-full"
        style={{ gridTemplateColumns: `repeat(${Math.max(columns, 1)}, minmax(0, 1fr))`, gap: 2 }}
      >
        {cell.contents.map((molecule) => (
          <div key={molecule.id} className="relative">
            <Leaf style={{ inset: 0 }} />
          </div>
        ))}
      </div>
    );
  }

  // A mount: one card filling it, or an empty region.
  return <div className="relative h-full w-full">{isMount(cell) && cell.molecule && <Leaf style={{ inset: 0 }} />}</div>;
}

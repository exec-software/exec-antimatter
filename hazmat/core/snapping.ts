/**
 * Cards snapping to each other.
 *
 * Dragging a card near another one joins them, the way two bricks join: they become a cluster that
 * moves, resizes and saves as one thing. The vocabulary already had a word for that and it is
 * `Molecule` -- atoms bound into a unit -- so snapping is not a new concept in the model, only a
 * new gesture for one that existed. Two single-atom cards snapped side by side are one two-atom
 * molecule arranged in columns.
 *
 * Which also says what snapping cannot do. A molecule arranges its atoms by one rule, so clusters
 * are rows, columns and grids, not arbitrary shapes. An L needs a layout card, which holds a
 * region and can nest splits to any depth. Those are the two tools and they are different on
 * purpose: snapping is quick and loose, a layout card is deliberate and exact.
 *
 * Pure, and tested, for the same reason the docking maths is: this is the part that decides
 * whether the gesture feels like magnetism or like a fight.
 */
import type { TileArrangement } from './lattice';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SnapSide = 'left' | 'right' | 'above' | 'below';

export interface Snap {
  /** The card being joined to. */
  target: string;
  side: SnapSide;
  /** How the cluster will arrange itself once they are one. */
  arrangement: TileArrangement;
  /** The space the cluster will occupy, for showing before the drop. */
  union: Rect;
}

export interface SnapTuning {
  /** How close an edge has to be, in pixels. */
  reach: number;
  /** How much the two have to line up along the other axis, as a fraction of the smaller one. */
  overlap: number;
}

export const SNAP_TUNING: SnapTuning = { reach: 26, overlap: 0.35 };

const right = (rect: Rect) => rect.x + rect.width;
const bottom = (rect: Rect) => rect.y + rect.height;

/** How much two spans share, as a fraction of the shorter one. 0 when they miss each other. */
function share(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const overlap = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
  const shorter = Math.min(aEnd - aStart, bEnd - bStart);
  return shorter <= 0 ? 0 : Math.max(overlap, 0) / shorter;
}

export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(right(a), right(b)) - x, height: Math.max(bottom(a), bottom(b)) - y };
}

/**
 * The best card to snap to, if any.
 *
 * Everything is in fractions of the region; `box` turns a pixel tolerance into one, so the gesture
 * feels the same in a small region as in a large one. Candidates exclude the dragged card itself,
 * which the caller is responsible for leaving out.
 */
export function snapFor(
  dragged: Rect,
  candidates: readonly { id: string; rect: Rect }[],
  box: { width: number; height: number },
  tuning: SnapTuning = SNAP_TUNING,
): Snap | null {
  const reachX = tuning.reach / Math.max(box.width, 1);
  const reachY = tuning.reach / Math.max(box.height, 1);

  let best: Snap | null = null;
  let bestGap = Number.POSITIVE_INFINITY;

  for (const { id, rect } of candidates) {
    const vertical = share(dragged.y, bottom(dragged), rect.y, bottom(rect));
    const horizontal = share(dragged.x, right(dragged), rect.x, right(rect));

    const sides: { side: SnapSide; gap: number; ok: boolean }[] = [
      // Beside it: the edges meet and the two line up vertically.
      { side: 'right', gap: Math.abs(dragged.x - right(rect)) / reachX, ok: vertical >= tuning.overlap },
      { side: 'left', gap: Math.abs(right(dragged) - rect.x) / reachX, ok: vertical >= tuning.overlap },
      // Under or over it: the edges meet and the two line up horizontally.
      { side: 'below', gap: Math.abs(dragged.y - bottom(rect)) / reachY, ok: horizontal >= tuning.overlap },
      { side: 'above', gap: Math.abs(bottom(dragged) - rect.y) / reachY, ok: horizontal >= tuning.overlap },
    ];

    for (const candidate of sides) {
      if (!candidate.ok || candidate.gap > 1 || candidate.gap >= bestGap) continue;
      bestGap = candidate.gap;
      best = {
        target: id,
        side: candidate.side,
        arrangement: candidate.side === 'left' || candidate.side === 'right' ? 'columns' : 'stack',
        union: union(dragged, rect),
      };
    }
  }

  return best;
}

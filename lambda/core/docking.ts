/**
 * Where a dragged card will land.
 *
 * This is the whole of what makes docking feel right or wrong, so it is kept here: pure, with no
 * DOM, and tested. The complaint it exists to answer is that drop detection in IDEs "always feels
 * off", and in nearly every case the cause is the same one: the zone under the pointer is
 * recomputed from scratch on every mouse move, so a pointer sitting near a boundary flickers
 * between two answers and the preview strobes. Pixels of hand tremor become a decision.
 *
 * The fix is hysteresis. A zone that is already chosen is harder to leave than it was to enter, so
 * the boundary you cross going in is not the boundary you cross coming out. There is a dead band
 * between them, and inside it nothing changes. That is the difference between a target that feels
 * magnetic and one that feels nervous.
 */
export type DockZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DockTuning {
  /** How much of the region, as a fraction, counts as an edge. */
  band: number;
  /** How much wider that edge gets once it is the chosen one. The dead band. */
  stick: number;
  /** Below this many pixels a region is too small to split meaningfully. */
  minimumPixels: number;
}

export const DOCK_TUNING: DockTuning = { band: 0.28, stick: 0.09, minimumPixels: 120 };

/**
 * The zone for a pointer over a region, given where it was.
 *
 * `previous` is what makes this stable; pass the last answer for this same region, or null when
 * the pointer has just arrived. Distances are measured as fractions of the region so that a wide
 * region does not get a wider grab area in proportion to its size.
 */
export function zoneFor(
  box: Box,
  x: number,
  y: number,
  previous: DockZone | null,
  tuning: DockTuning = DOCK_TUNING,
): DockZone {
  // A region too small to divide usefully only ever accepts the whole of itself. Splitting a
  // 90-pixel pane produces two 45-pixel panes, neither of which can show anything.
  if (box.width < tuning.minimumPixels || box.height < tuning.minimumPixels) return 'center';

  const fx = (x - box.left) / box.width;
  const fy = (y - box.top) / box.height;
  const distance: Record<Exclude<DockZone, 'center'>, number> = {
    left: fx, right: 1 - fx, top: fy, bottom: 1 - fy,
  };

  // The chosen edge is held on to; any other edge has to win by more than the dead band.
  const threshold = (zone: Exclude<DockZone, 'center'>): number => {
    if (previous === zone) return tuning.band + tuning.stick;
    if (previous === 'center') return tuning.band - tuning.stick;
    return tuning.band;
  };

  let best: DockZone = 'center';
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const zone of ['left', 'right', 'top', 'bottom'] as const) {
    const reach = distance[zone];
    if (reach < threshold(zone) && reach < bestDistance) {
      best = zone;
      bestDistance = reach;
    }
  }
  return best;
}

/**
 * The rectangle a drop would occupy, as fractions of the region.
 *
 * Shown before the drop, not after it: the single most effective thing a docking surface can do is
 * let go of guessing. Someone who can see the result does not have to drop and undo to find out.
 */
export function previewRect(zone: DockZone): { x: number; y: number; width: number; height: number } {
  switch (zone) {
    case 'left': return { x: 0, y: 0, width: 0.5, height: 1 };
    case 'right': return { x: 0.5, y: 0, width: 0.5, height: 1 };
    case 'top': return { x: 0, y: 0, width: 1, height: 0.5 };
    case 'bottom': return { x: 0, y: 0.5, width: 1, height: 0.5 };
    default: return { x: 0, y: 0, width: 1, height: 1 };
  }
}

/** How a zone divides a region: which way, and whether the new part comes first. */
export function splitFor(zone: Exclude<DockZone, 'center'>): {
  direction: 'row' | 'column';
  insert: 'before' | 'after';
} {
  if (zone === 'left') return { direction: 'row', insert: 'before' };
  if (zone === 'right') return { direction: 'row', insert: 'after' };
  if (zone === 'top') return { direction: 'column', insert: 'before' };
  return { direction: 'column', insert: 'after' };
}

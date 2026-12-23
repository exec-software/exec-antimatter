/**
 * Where full-screen things sit.
 *
 * Pure geometry, in core, for the same reason docking and snapping are: an arrangement that can be
 * computed without a DOM can be checked without one, and Antimatter Next has to be able to read
 * this without React.
 */
import type { StageMode } from './lattice';

export interface StageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where each staged card sits, as fractions of the surface. */
export function stageRects(count: number, mode: StageMode): StageRect[] {
  if (count <= 0) return [];
  if (count === 1 || mode === 'single') {
    // `single` with several staged is a transitional state, not an error: the first one shows.
    return [{ x: 0, y: 0, width: 1, height: 1 }];
  }
  if (mode === 'split') {
    const share = 1 / count;
    return Array.from({ length: count }, (_, index) => ({
      x: index * share, y: 0, width: share, height: 1,
    }));
  }
  /*
   * Picture in picture: the first card has the surface, and the rest are inset along the bottom
   * right, newest nearest the corner. Small enough to be watched rather than used, which is what
   * the arrangement is for.
   */
  const inset = 0.02;
  const width = 0.26;
  const height = 0.26;
  return [
    { x: 0, y: 0, width: 1, height: 1 },
    ...Array.from({ length: count - 1 }, (_, index) => ({
      x: 1 - inset - width,
      y: 1 - inset - height - index * (height + inset),
      width,
      height,
    })),
  ];
}

/**
 * How much the surface moves.
 *
 * Scope: universal. A theme is no longer a palette. It carries the frame, the treatment of the
 * backdrop and now the motion, because all three are decisions about how the surface presents
 * itself and splitting them across three settings pages would be a filing decision pretending to
 * be a design one.
 *
 * Two values, not a slider. 'alive' is the designed behaviour; 'still' removes motion that is
 * only expressive and keeps the frame's fades, which are not -- a corner mark that cannot fade
 * has to be either always there or never there, and both are worse. The system's own
 * `prefers-reduced-motion` is honoured on top of this and always wins.
 */
import { storedUnderEitherName } from './renamed';

export const MOTION_MODES = ['alive', 'still'] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

const KEY = 'antimatter.lambda.motion';

export function storedMotion(): MotionMode {
  try {
    const raw = storedUnderEitherName(KEY);
    return (MOTION_MODES as readonly string[]).includes(raw ?? '') ? (raw as MotionMode) : 'alive';
  } catch {
    return 'alive';
  }
}

export function storeMotion(mode: MotionMode): void {
  try { window.localStorage.setItem(KEY, mode); } catch { /* a preference is not worth throwing over */ }
}

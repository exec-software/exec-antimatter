/**
 * Layers: the same desktop, looked at differently.
 *
 * Scope: universal. A layer is a lens, not a screen. The cards do not move, nothing is saved or
 * loaded, nothing is navigated to -- the identical surface is drawn with something else made
 * visible and editable.
 *
 * That distinction carries the whole idea. The alternative, a separate node editor you open,
 * teaches people that there are two things: the real desktop, and the programming one. Almost
 * nobody crosses from the first to the second, because crossing means leaving. Here you cross by
 * looking harder at what you already have, and your work is still in front of you while you do.
 */

/**
 * Which lens.
 *
 * `desktop` is the free surface and the default -- not one option among several but the thing the
 * others are drawn over (LAM-0001). `wiring` reveals what each card can be connected by, and what
 * it is already connected to.
 */
export const LAYERS = ['desktop', 'wiring'] as const;
export type Layer = (typeof LAYERS)[number];

export const LAYER_TITLE: Record<Layer, string> = {
  desktop: 'Desktop',
  wiring: 'Wiring',
};

export const LAYER_SAYS: Record<Layer, string> = {
  desktop: 'Cards where you put them.',
  wiring: 'Connect one card to another.',
};

const KEY = 'antimatter.lambda.layer';

/**
 * Not saved, deliberately.
 *
 * A layer is where your attention is, not what your desktop is, and the two are different kinds
 * of thing. Opening the surface to find it in wiring view because that is where you left it a
 * week ago would be a small unpleasant surprise, and the free desktop is the default every time
 * for the same reason it is the default at all.
 */
export const storedLayer = (): Layer => 'desktop';

export function rememberLayer(layer: Layer): void {
  // Kept for the length of the session only, so switching away and back does not lose your place.
  try { sessionStorage.setItem(KEY, layer); } catch { /* private mode, and it does not matter */ }
}

export function layerThisSession(): Layer {
  try {
    const raw = sessionStorage.getItem(KEY);
    return LAYERS.includes(raw as Layer) ? (raw as Layer) : 'desktop';
  } catch { return 'desktop'; }
}

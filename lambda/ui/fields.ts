/**
 * Reading a typed value out of a text box.
 *
 * Its own module rather than a helper inside `Properties.tsx`, for two reasons. A components
 * file that also exports a function is refused Fast Refresh (LAM-0006), and this is the one part
 * of a properties pane worth testing without a DOM: the rendering is a judgement you check by
 * looking, and the parsing is a rule you check by asserting.
 */
import type { PropertySpec } from '../core/atom';

/**
 * What a person typed, as the property's own type, or `undefined` when it is not readable.
 *
 * `undefined` means "leave it alone", not "clear it". Somebody halfway through typing a number
 * has not asked for the card to be set to nothing, and a pane that wrote a broken value on every
 * keystroke would make a number box impossible to use.
 *
 * Numbers are clamped to the declared range here, where the person can see the result, rather
 * than at render. `resolveProps` clamps too, but only for the draw -- so an out-of-range value
 * stored by this pane would show as the limit while the box went on claiming something else.
 */
export function readTyped(spec: PropertySpec, text: string): unknown | undefined {
  if (spec.type === 'number') {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return undefined;
    return Math.min(Math.max(value, spec.min ?? value), spec.max ?? value);
  }
  if (spec.type === 'enum') return spec.values?.includes(text) ? text : undefined;
  if (spec.type === 'boolean') return text === 'true' ? true : text === 'false' ? false : undefined;
  return text;
}

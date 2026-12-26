/**
 * Open a summoned screen in a pane down the side instead of on the page.
 *
 * Off by default, and a setting rather than a mode, because it is a preference about habit
 * rather than a thing an arrangement should carry: somebody who thinks of Settings as a drawer
 * wants it as a drawer everywhere, and somebody who does not should never see one.
 *
 * It is the exception to the rule in `apps.ts` and it has to be, because the rule is about
 * *where your work is* and a pane is the one answer that does not disturb it: it takes space
 * from the edge, pushes nothing, and leaves when you are done. The cost is that it is a
 * container, which this design otherwise does not have -- hence off unless asked for.
 */
import { storedUnderEitherName } from './renamed';

const KEY = 'antimatter.lambda.panes';

export function storedPanes(): boolean {
  try {
    return storedUnderEitherName(KEY) === 'on';
  } catch {
    return false;
  }
}

export function storePanes(on: boolean): void {
  try { window.localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* a preference is not worth throwing over */ }
}

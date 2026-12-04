import type { AchievementCounter } from '../../src/api/achievements';

/**
 * Reporting side of the unlock grid.
 *
 * Every call is best-effort and silent. The preload is loaded once when the window opens, so a
 * window that was already up when this shipped has no `achievements` namespace at all, and a
 * counter that throws from a click handler would take a working feature down with it for the
 * sake of a trophy. Nothing here is allowed to be load-bearing.
 */
export function record(counter: AchievementCounter, amount = 1): void {
  try {
    void window.electronAPI?.achievements?.record(counter, amount)?.catch?.(() => {});
  } catch {
    // Deliberately nothing: an unlock is never worth an error in the thing being unlocked.
  }
}

/**
 * A rapid-repetition detector, for the one unlock that is about doing something absurdly fast.
 *
 * Anker's charger notices you spinning its dial twenty times in ten seconds and shows you a pair
 * of angry eyes. This is that: the caller pokes it on each repeat of some gesture, and it counts
 * one "spin" only when the pokes come close enough together to be deliberate. Idle time resets
 * it, so a person who clicks the same thing twice an hour never drifts into it by accident.
 */
export function spin(windowMs = 10_000, needed = 8): void {
  const now = Date.now();
  recent.push(now);
  while (recent.length && now - recent[0] > windowMs) recent.shift();
  if (recent.length < needed) return;
  recent.length = 0;
  record('dial.spun', needed);
}
const recent: number[] = [];

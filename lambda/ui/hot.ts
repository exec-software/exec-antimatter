/**
 * Replacing code while it runs.
 *
 * Scope: universal, and foundational rather than a convenience (LAM-0006). On Anomalous an agent
 * runs below the applications and writes interface as it goes -- you describe a view and it is
 * there, you say "not like that" and it is different, and nothing restarts. That is not a dev
 * loop with better ergonomics, it is the normal way the system runs, so the ability to swap an
 * implementation underneath something that is on screen has to be in the surface rather than in
 * whatever tooling happened to build it.
 *
 * In this build the transport is Vite's. That is fine and it is temporary: the transport is the
 * uninteresting half. What matters is that everything swappable goes through the registry, which
 * is ours, and that a swap of the code behind a card leaves the card -- its place, its size, its
 * props, its neighbours -- exactly where it was. The arrangement is not the code and must not be
 * reloaded with it.
 */

/**
 * Re-register this module's atoms when it is replaced, instead of reloading the page.
 *
 * Without it Vite walks up to the nearest accepting module and, finding none, reloads the whole
 * window. That works -- the arrangement is persisted, so it comes back -- but it throws away
 * everything in memory on the way: a running game, a streaming reply, a scroll position, an open
 * settings page. "It came back" is not the same as "it never went away", and the difference is
 * the entire feeling of the environment.
 *
 * `register` is the module's own registration function, called again with the new code. The
 * registry rebinds the id, bumps its generation, and every card drawing that atom repaints with
 * the new implementation -- including a card whose previous implementation threw.
 */
export function acceptAtomSwap(
  hot: { accept(callback: (module: unknown) => void): void } | undefined,
  register: (module: unknown) => void,
): void {
  if (!hot) return;
  hot.accept((module) => {
    if (!module) return;
    try {
      register(module);
    } catch (error) {
      // A swap that throws must not take down the surface that is hosting it. The old code keeps
      // running, the console says why, and the next save gets another go.
      console.error('[lambda] Could not swap in the new atom; keeping the running one.', error);
    }
  });
}

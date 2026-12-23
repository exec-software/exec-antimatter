/**
 * Running a second Antimatter beside the one you depend on.
 *
 * Antimatter is the application an agent works inside, so rebuilding it while that agent is
 * using it is the normal case rather than an unusual one. Without a way to run a second copy,
 * every restart during development interrupts whatever the agent was in the middle of -- and the
 * person doing the development is the person whose assistant just died.
 *
 * `ANTIMATTER_INSTANCE=<name>` gives this process its own `userData` directory. That one change
 * carries almost everything, because every store in the application is keyed to that path:
 * settings, conversations, grants, sources, notes, the scheduler's queues.
 *
 * ## Why this does not weaken the single-instance lock
 *
 * The lock exists because scheduler claims and MCP workspace leases are process-local, so two
 * processes over *the same durable queues* would be two authorities over one set of facts. The
 * lock is about shared state, not about how many windows exist.
 *
 * Electron keeps its lock file inside `userData`, so redirecting the path before asking for the
 * lock gives a named instance its own lock. Both run; neither can take the other's. Nothing is
 * bypassed, which matters -- a flag that skipped the lock would also let two processes share one
 * directory, which is the thing the lock was written to prevent.
 *
 * ## Why the name is restricted
 *
 * It becomes a directory name, taken from the environment, so it is checked rather than trusted.
 * A name with a separator in it would escape the directory the real profiles live in, and the
 * failure would look like "my settings disappeared".
 */
import { join } from 'node:path';
import type { App } from 'electron';

const VALID = /^[a-z0-9][a-z0-9-]{0,31}$/i;

/** The name of this instance, or null for the ordinary one. */
export function instanceName(env: NodeJS.ProcessEnv = process.env): string | null {
  const asked = env.ANTIMATTER_INSTANCE?.trim();
  if (!asked) return null;
  if (!VALID.test(asked)) {
    // Loud, and then carry on as the ordinary instance -- which is the safe direction. Quietly
    // falling back would be worse: the sandbox would share the real profile and nothing would
    // say so until something was overwritten.
    console.error(`Ignoring ANTIMATTER_INSTANCE=${asked}: a name may only be letters, digits and hyphens.`);
    return null;
  }
  return asked;
}

/**
 * Point this process at its own profile, before anything reads one.
 *
 * Must run before the first `app.getPath('userData')` and before the single-instance lock is
 * requested. Returns the name so the caller can say so in the window title: two identical
 * windows where one is disposable is a mistake waiting to happen.
 */
export function useInstanceProfile(app: App, env: NodeJS.ProcessEnv = process.env): string | null {
  const name = instanceName(env);
  if (!name) return null;
  const ordinary = app.getPath('userData');
  app.setPath('userData', `${ordinary}-${name}`);
  // Caches and logs follow the profile, or the sandbox warms the real one's caches.
  try {
    app.setPath('sessionData', join(`${ordinary}-${name}`, 'session'));
  } catch {
    /* Older Electron without sessionData: the session then lives under userData anyway. */
  }
  return name;
}

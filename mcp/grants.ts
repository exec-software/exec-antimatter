import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

/**
 * Folders the user has allowed tools to touch besides the project, and the escape hatch that
 * suspends the boundary altogether.
 *
 * **Why a file and not an environment variable.** The workspace arrives in `ANTIMATTER_WORKSPACE`,
 * which every server process reads once at spawn — that is fine for a value chosen before the
 * conversation starts, and useless for one granted in the middle of it. A grant has to reach
 * servers that are already running, including the ones a sub-agent spawned for itself, and it has
 * to stop reaching them the moment it is revoked. So it lives in a small file that is re-read on
 * the call that needs it, and the cost of that read is paid only by a path that would otherwise
 * have been refused outright.
 *
 * **Grants do not survive the app.** `session` is minted by the main process at startup and
 * written here; a file left behind by a previous run names a session that is over and is ignored
 * entirely. There is deliberately no "remember this folder" — a standing hole in the boundary is
 * the thing the boundary exists to prevent, and the pill makes re-granting a click.
 */
export interface ToolGrantsFile {
  version: 1;
  /** The run that owns these grants. A file from an earlier run grants nothing. */
  session: string;
  /** Extra roots, each already canonical when written. */
  roots: Array<{ path: string; grantedAt: number; reason?: string }>;
  /** The whole boundary suspended, for every tool and every agent, until revoked. */
  unbounded: boolean;
}

export const GRANTS_ENV = 'ANTIMATTER_TOOL_GRANTS';
export const SESSION_ENV = 'ANTIMATTER_TOOL_SESSION';

/**
 * Where the grants live. The env var is authoritative because the main process knows its own
 * userData directory and a bare Node child does not; the fallback only keeps a server spawned
 * before this existed from reading a stranger's file, by pointing at the same place Electron
 * would have.
 */
export const grantsPath = (): string =>
  process.env[GRANTS_ENV] || join(homedir(), '.config', 'antimatter', 'tool-grants.json');

export const emptyGrants = (session: string): ToolGrantsFile =>
  ({ version: 1, session, roots: [], unbounded: false });

const containedBy = (root: string, target: string): boolean =>
  target === root || target.startsWith(root + sep);

/**
 * Read the grants that apply to this run. Anything unreadable, malformed, versioned differently,
 * or stamped with another session yields no grants at all — a grant file that cannot be
 * understood must narrow what tools may do, never widen it.
 */
export function readGrants(session = process.env[SESSION_ENV] ?? ''): ToolGrantsFile {
  const none = emptyGrants(session);
  if (!session) return none;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(grantsPath(), 'utf8'));
  } catch {
    return none;
  }
  if (!parsed || typeof parsed !== 'object') return none;
  const file = parsed as ToolGrantsFile;
  if (file.version !== 1 || file.session !== session) return none;
  const roots = Array.isArray(file.roots) ? file.roots : [];
  return {
    version: 1,
    session,
    unbounded: file.unbounded === true,
    roots: roots
      .filter((entry) => entry && typeof entry.path === 'string' && isAbsolute(entry.path))
      .map((entry) => ({
        path: resolve(entry.path),
        grantedAt: Number.isFinite(entry.grantedAt) ? entry.grantedAt : 0,
        ...(typeof entry.reason === 'string' ? { reason: entry.reason } : {}),
      })),
  };
}

/**
 * Is `target` inside something the user granted?
 *
 * Applies the SAME symlink discipline the workspace boundary uses: a granted folder is resolved
 * before comparison, and the caller passes an anchor that has already been resolved. Granting
 * ~/Downloads must not grant whatever a link inside it points at.
 */
export function grantedRootFor(realAnchor: string, grants: ToolGrantsFile): string | null {
  if (grants.unbounded) return 'unbounded';
  for (const entry of grants.roots) {
    let realRoot: string;
    try {
      realRoot = realpathSync(entry.path);
    } catch {
      continue; // a granted folder that has since gone grants nothing
    }
    if (containedBy(realRoot, realAnchor)) return entry.path;
  }
  return null;
}

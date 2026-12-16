import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { emptyGrants, readGrants, type ToolGrantsFile } from '../../mcp/grants';
import { writePrivateFileAtomic } from './privateState';

/**
 * The folders tools may touch besides the project, and the switch that suspends the boundary.
 *
 * Main owns this; the MCP servers only read it (see `mcp/grants.ts` for why it is a file). The
 * session id is minted once per run and written into every grant, so a file surviving a crash
 * grants nothing to the next run — the boundary comes back on its own, and a grant never
 * outlives the sitting in which it was reasonable.
 */
const SESSION = randomUUID();
export const session = (): string => SESSION;

let location = '';
let current: ToolGrantsFile = emptyGrants(SESSION);

/** Called once at startup, before any MCP server is spawned, so every child sees the same file. */
export function open(path: string): void {
  location = path;
  // Start from nothing rather than from whatever is on disk: a previous run's grants are not
  // this run's, and writing immediately means a stale file can never be read as current.
  current = emptyGrants(SESSION);
  persist();
}

export const state = (): ToolGrantsFile => ({
  ...current,
  roots: current.roots.map((root) => ({ ...root })),
});

export const storeLocation = (): string => location;

function persist(): void {
  if (!location) throw new Error('Tool grants were used before their file was opened.');
  writePrivateFileAtomic(location, JSON.stringify(current, null, 2));
}

/**
 * Allow a folder for the rest of this run.
 *
 * The path is canonicalised before it is stored, so what the user approved is a real directory
 * and not a symlink whose destination could be changed afterwards. It must exist and be a
 * directory: granting a path that is not there yet would be granting its future, whatever that
 * turns out to be.
 */
export function grant(path: unknown, reason?: unknown): ToolGrantsFile {
  if (typeof path !== 'string' || !path.trim()) throw new Error('A folder path is required.');
  const requested = resolve(path.trim());
  if (!isAbsolute(requested)) throw new Error('A granted folder must be an absolute path.');
  let canonical: string;
  try {
    canonical = realpathSync(requested);
  } catch {
    throw new Error(`${requested} is not there.`);
  }
  if (!statSync(canonical).isDirectory()) throw new Error(`${canonical} is not a folder.`);
  if (current.roots.some((root) => root.path === canonical)) return state();
  const note = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : undefined;
  current = {
    ...current,
    roots: [...current.roots, { path: canonical, grantedAt: Date.now(), ...(note ? { reason: note } : {}) }],
  };
  persist();
  return state();
}

export function revoke(path: unknown): ToolGrantsFile {
  const canonical = typeof path === 'string' ? resolve(path) : '';
  current = { ...current, roots: current.roots.filter((root) => root.path !== canonical) };
  persist();
  return state();
}

/**
 * Suspend the boundary entirely, or put it back.
 *
 * Separate from the folder list rather than "a grant for /", because the two are different
 * decisions and should read differently when someone opens the menu later and asks what is
 * currently allowed.
 */
export function setUnbounded(on: unknown): ToolGrantsFile {
  current = { ...current, unbounded: on === true };
  persist();
  return state();
}

/** Everything off, in one action, without having to revoke folders one at a time. */
export function revokeAll(): ToolGrantsFile {
  current = emptyGrants(SESSION);
  persist();
  return state();
}

/** What a freshly spawned server needs in order to read the same grants. */
export const childEnv = (): Record<string, string> => ({
  ANTIMATTER_TOOL_GRANTS: location,
  ANTIMATTER_TOOL_SESSION: SESSION,
});

/** Test seam and self-check: what a child process would actually see. */
export const asChildSees = (): ToolGrantsFile => readGrants(SESSION);

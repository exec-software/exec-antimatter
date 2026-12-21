/**
 * Finding a Nib workspace and judging how out of date it is.
 *
 * The manifest says what the pipeline is; this says where it stands. "Which of these four stages
 * do I actually need to run" is the question the panel exists to answer, and answering it well is
 * most of the value — a 40-minute engine build you did not need is worse than no button at all.
 */

import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import {
  WORKSPACE_MANIFEST, findStage, parseEngineWorkspace,
  type EngineTarget, type EngineWorkspace, type Freshness, type PipelineStage,
  type StageState, type TargetState, type VersionState,
} from '../api/engineWorkspace';

/** A manifest is read, not executed, but it is still a file from a repository. */
const MAX_MANIFEST_BYTES = 1024 * 1024;
/** Per stage. `engine/` holds a whole engine source tree; the walk has to end somewhere. */
const MAX_WALK_ENTRIES = 20000;
const MAX_WALK_DEPTH = 12;
/** Directories that are never sources, and are the largest things in a game repository. */
const SKIPPED = new Set(['.git', '.godot', '.import', 'node_modules', '__pycache__', '.cache', 'work']);

/**
 * Files that are build output even when they sit in a source directory.
 *
 * Without this, a stage that watches `gehenna/src` reads `gehenna/src/nib_headless.o` as a source
 * and reports the stage stale immediately after building it, because compiling is what wrote that
 * object file. A compiled artifact is never a source, wherever it is parked.
 */
const BUILT = new Set([
  '.o', '.obj', '.a', '.lib', '.so', '.dylib', '.dll', '.d', '.gch', '.pch',
  '.pyc', '.pyo', '.nil', '.log', '.tmp', '.swp',
]);

const inside = (root: string, path: string): boolean => {
  const rest = relative(root, path);
  return rest === '' || (!rest.startsWith(`..${sep}`) && rest !== '..' && !isAbsolute(rest));
};

/**
 * Resolve a declared relative path and confirm it stays in the workspace after symlinks.
 *
 * The manifest layer already rejected `..` and absolute forms as strings. This is the other half:
 * a repository can contain a symlink, and `heroos/bin -> /usr/lib` is a path that passes every
 * string check. Returns null when the path does not exist, which is a normal answer here — an
 * artifact that has not been built yet is exactly what the caller wants to know about.
 */
function resolveInside(root: string, relativeTo: string, value: string): string | null {
  const candidate = resolve(root, relativeTo, value);
  if (!inside(root, candidate)) return null;
  if (!existsSync(candidate)) return candidate;
  try {
    const real = realpathSync(candidate);
    return inside(root, real) ? real : null;
  } catch {
    return null;
  }
}

export interface NewestFile { path: string; mtimeMs: number; truncated: boolean }

/**
 * The newest modification time under a set of paths.
 *
 * `exclude` holds this stage's own artifacts. Without it a stage that watches `heroos` and
 * produces `heroos/bin/heroos.nil` compares the output against itself, and the answer flips
 * between fresh and stale depending on which file the walk reached last.
 */
export function newestUnder(root: string, paths: string[], exclude: Set<string>): NewestFile | null {
  let newest: { path: string; mtimeMs: number } | null = null;
  let budget = MAX_WALK_ENTRIES;
  let truncated = false;

  const consider = (path: string, mtimeMs: number): void => {
    if (!newest || mtimeMs > newest.mtimeMs) newest = { path, mtimeMs };
  };

  const walk = (path: string, depth: number): void => {
    if (budget <= 0) { truncated = true; return; }
    if (exclude.has(path)) return;
    budget -= 1;
    let info;
    try { info = lstatSync(path); } catch { return; }
    // Symlinks are not followed during the walk: a link into the build tree would make a stage
    // look stale forever, and a link out of the workspace is not ours to read.
    if (info.isSymbolicLink()) return;
    if (info.isFile()) {
      const dot = path.lastIndexOf('.');
      const extension = dot > path.lastIndexOf(sep) ? path.slice(dot).toLowerCase() : '';
      if (!BUILT.has(extension)) consider(path, info.mtimeMs);
      return;
    }
    if (!info.isDirectory() || depth >= MAX_WALK_DEPTH) return;
    let entries: string[];
    try { entries = readdirSync(path); } catch { return; }
    for (const entry of entries) {
      if (SKIPPED.has(entry)) continue;
      walk(join(path, entry), depth + 1);
      if (budget <= 0) { truncated = true; return; }
    }
  };

  for (const value of paths) {
    const absolute = resolveInside(root, '', value);
    if (absolute) walk(absolute, 0);
  }
  return newest ? { ...(newest as { path: string; mtimeMs: number }), truncated } : null;
}

/** How one stage's artifacts stand against its sources. */
export function stageFreshness(root: string, stage: PipelineStage): Omit<StageState, 'blockedBy'> {
  if (stage.produces.length === 0) {
    return {
      stageId: stage.id,
      freshness: 'unknown' as Freshness,
      reason: 'This stage declares no artifacts, so Antimatter cannot tell whether it has run.',
      builtAt: null,
    };
  }

  const produced: { path: string; mtimeMs: number }[] = [];
  for (const value of stage.produces) {
    const absolute = resolveInside(root, '', value);
    if (!absolute || !existsSync(absolute)) {
      return { stageId: stage.id, freshness: 'missing', reason: `${value} does not exist.`, builtAt: null };
    }
    try {
      produced.push({ path: absolute, mtimeMs: statSync(absolute).mtimeMs });
    } catch {
      return { stageId: stage.id, freshness: 'missing', reason: `${value} could not be read.`, builtAt: null };
    }
  }

  // The oldest artifact decides: one stale output means the stage has to run again.
  const oldest = produced.reduce((lowest, entry) => (entry.mtimeMs < lowest.mtimeMs ? entry : lowest));
  const builtAt = new Date(oldest.mtimeMs).toISOString();
  if (stage.watches.length === 0) {
    return { stageId: stage.id, freshness: 'unknown', reason: 'Built, but this stage declares no sources to compare against.', builtAt };
  }

  const newest = newestUnder(root, stage.watches, new Set(produced.map((entry) => entry.path)));
  if (!newest) return { stageId: stage.id, freshness: 'unknown', reason: 'None of the declared sources could be read.', builtAt };
  if (newest.mtimeMs > oldest.mtimeMs) {
    const where = relative(root, newest.path) || newest.path;
    const suffix = newest.truncated ? ' (source scan was truncated)' : '';
    return { stageId: stage.id, freshness: 'stale', reason: `${where} is newer than ${relative(root, oldest.path)}${suffix}.`, builtAt };
  }
  return {
    stageId: stage.id,
    freshness: 'fresh',
    reason: newest.truncated ? 'Up to date, though the source scan was truncated.' : 'Up to date.',
    builtAt,
  };
}

export interface WorkspaceLoad {
  workspace: EngineWorkspace | null;
  /** Why there is no workspace: not found, or the manifest is wrong and how. */
  error: string | null;
  /** Where Antimatter looked, so "no workspace" is actionable. */
  searched: string;
  /** The folder that is actually open, which may sit below the manifest's directory. */
  openedAt: string;
  /** Directories climbed to reach the manifest. 0 means it was in the open folder. */
  levelsUp: number;
  /** The target whose directory contains the open folder, when one does. */
  suggestedTargetId: string | null;
}

/**
 * How far up to look for a manifest.
 *
 * Deep enough for a game inside a monorepo inside a workspace folder, shallow enough that a
 * mistyped path does not end up reading something from six directories away.
 */
const MAX_ASCENT = 16;

/** Read one candidate manifest. Returns null when there is nothing there to read. */
function readManifest(directory: string, openedAt: string, levelsUp: number): WorkspaceLoad | null {
  const manifestPath = join(directory, WORKSPACE_MANIFEST);
  if (!existsSync(manifestPath)) return null;
  const base = { searched: manifestPath, openedAt, levelsUp, suggestedTargetId: null };
  try {
    const info = lstatSync(manifestPath);
    if (info.isSymbolicLink()) return { workspace: null, error: `${WORKSPACE_MANIFEST} is a symbolic link, which is not read.`, ...base };
    if (!info.isFile()) return { workspace: null, error: `${WORKSPACE_MANIFEST} is not a file.`, ...base };
    if (info.size > MAX_MANIFEST_BYTES) return { workspace: null, error: `${WORKSPACE_MANIFEST} is larger than 1 MiB.`, ...base };
    const workspace = parseEngineWorkspace(readFileSync(manifestPath, 'utf8'), directory, manifestPath);
    return { workspace, error: null, ...base, suggestedTargetId: targetContaining(workspace, openedAt) };
  } catch (error) {
    return { workspace: null, error: error instanceof Error ? error.message : 'The manifest could not be read.', ...base };
  }
}

/**
 * The target whose directory the open folder is in, if any.
 *
 * Opening `exec-nibz/heroos` should select Heroos rather than whichever target the manifest
 * happens to list first. The deepest match wins, so a target nested inside another is preferred
 * over its parent.
 */
function targetContaining(workspace: EngineWorkspace, openedAt: string): string | null {
  let best: { id: string; depth: number } | null = null;
  for (const target of workspace.targets) {
    const directory = resolveInside(workspace.root, '', target.directory);
    if (!directory || !inside(directory, openedAt)) continue;
    const depth = target.directory.split('/').length;
    if (!best || depth > best.depth) best = { id: target.id, depth };
  }
  return best?.id ?? null;
}

/**
 * Find the manifest at the open folder, or above it.
 *
 * Plenty of work happens from inside a project rather than at its root — you open
 * `exec-nibz/heroos` because that is where the game is, and the pipeline that builds it is
 * declared two directories up. So this climbs.
 *
 * It climbs with limits. The search stops at the filesystem root and at the home directory, since
 * a manifest sitting directly in either is a mistake rather than a project; it climbs at most
 * sixteen levels; and the first manifest found wins even if it is malformed, because quietly
 * preferring a grandparent's manifest over the broken one next to you is worse than saying the
 * near one is broken.
 *
 * `levelsUp` is carried out of here so the panel can say where the manifest came from. Inheriting
 * a build pipeline from somewhere you did not open is fine when it is disclosed and nothing runs
 * unasked; it is not fine silently.
 */
export function loadEngineWorkspace(workspaceRoot: string | null): WorkspaceLoad {
  const absent = (searched: string, openedAt: string): WorkspaceLoad =>
    ({ workspace: null, error: null, searched, openedAt, levelsUp: 0, suggestedTargetId: null });
  if (!workspaceRoot) return absent('', '');

  let openedAt: string;
  try {
    openedAt = realpathSync(workspaceRoot);
  } catch {
    return {
      workspace: null, error: 'The open workspace could not be resolved.',
      searched: workspaceRoot, openedAt: workspaceRoot, levelsUp: 0, suggestedTargetId: null,
    };
  }

  let home: string | null = null;
  try { home = realpathSync(homedir()); } catch { home = null; }

  let directory = openedAt;
  for (let levelsUp = 0; levelsUp < MAX_ASCENT; levelsUp += 1) {
    // Neither of these is a project root, and reading a manifest from one would be a surprise.
    const excluded = directory === parse(directory).root || (home !== null && directory === home);
    if (!excluded) {
      const found = readManifest(directory, openedAt, levelsUp);
      if (found) return found;
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  // Report the open folder as where we looked: naming sixteen directories helps nobody.
  return absent(join(openedAt, WORKSPACE_MANIFEST), openedAt);
}

/** Read the rolling version a target records for itself, such as `v44`. */
function readVersion(root: string, target: EngineTarget): string | null {
  if (!target.versionFile) return null;
  const path = resolveInside(root, target.directory, target.versionFile);
  if (!path || !existsSync(path)) return null;
  try {
    const text = readFileSync(path, 'utf8').trim();
    // A VERSION file holds one short token; anything else is a different kind of file.
    return text && text.length <= 64 && !text.includes('\n') ? text : null;
  } catch {
    return null;
  }
}

/**
 * The state of one target: its version, and where each of its stages stands.
 *
 * The version gate is reported as `unknown` here and never run as part of a read. It is a script,
 * and a panel that executes a script because you opened it is the behaviour this whole design is
 * trying not to have. `checkVersionGate` runs it when someone asks.
 */
export function targetState(workspace: EngineWorkspace, target: EngineTarget): TargetState {
  const directory = resolveInside(workspace.root, '', target.directory);
  const stages = [...workspace.shared, ...target.stages];
  const freshness = new Map(stages.map((stage) => [stage.id, stageFreshness(workspace.root, stage)]));

  const resolved: StageState[] = stages.map((stage) => {
    const own = freshness.get(stage.id)!;
    // A prerequisite that is stale or missing blocks this stage; `unknown` does not, because it
    // only means the manifest declared nothing to judge by.
    const blockedBy = stage.requires.filter((id) => {
      const need = freshness.get(id);
      return need ? need.freshness === 'stale' || need.freshness === 'missing' : false;
    });
    return { ...own, blockedBy };
  });

  const version: VersionState = {
    version: readVersion(workspace.root, target),
    gate: 'unknown',
    detail: target.versionGate ? 'Not checked yet.' : 'This target declares no version gate.',
  };

  return {
    targetId: target.id,
    version,
    stages: resolved,
    directory: directory && existsSync(directory) ? directory : null,
    nilProject: target.nilProject ? resolveInside(workspace.root, target.directory, target.nilProject) : null,
  };
}

/**
 * Run a target's declared version gate.
 *
 * These scripts answer "has the version been advanced for this commit", which the build scripts
 * themselves enforce. Surfacing it is worth one bounded execution, on request: finding out from a
 * failed 40-minute build is the outcome worth avoiding.
 */
export async function checkVersionGate(
  workspace: EngineWorkspace,
  target: EngineTarget,
  timeoutMs = 15000,
): Promise<VersionState> {
  const version = readVersion(workspace.root, target);
  if (!target.versionGate) return { version, gate: 'unknown', detail: 'This target declares no version gate.' };
  const [program, ...args] = target.versionGate;
  /*
   * Resolved against the workspace root, not the target directory.
   *
   * `readCommand` validates every declared program as a workspace-relative path, so a manifest
   * writes `nibz/tools/bump-version.sh` — already including the target directory. Resolving it
   * against the directory as well looked for `nibz/nibz/tools/...`, found nothing, and reported
   * the gate as unknown on every target that had one.
   */
  const executable = resolveInside(workspace.root, '', program);
  if (!executable || !existsSync(executable)) {
    return { version, gate: 'unknown', detail: `The gate ${program} was not found.` };
  }
  return new Promise((done) => {
    execFile(executable, args, {
      cwd: resolveInside(workspace.root, '', target.directory) ?? workspace.root,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      shell: false,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const detail = `${stdout}${stderr}`.trim().split('\n').slice(-3).join(' ').slice(0, 400);
      if (!error) return done({ version, gate: 'pass', detail: detail || 'The version gate passes.' });
      const timedOut = (error as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
      done({
        version,
        gate: timedOut ? 'unknown' : 'fail',
        detail: timedOut ? 'The version gate did not finish within 15 seconds.' : (detail || 'The version gate refused.'),
      });
    });
  });
}

/** Resolve a stage's program and working directory, or say why it cannot be run. */
export function resolveStageCommand(
  workspace: EngineWorkspace,
  target: EngineTarget,
  stageId: string,
): { executable: string; args: string[]; cwd: string } | { error: string } {
  const stage = findStage(workspace, target, stageId);
  if (!stage) return { error: `Target "${target.id}" declares no stage "${stageId}".` };
  const [program, ...args] = stage.command;
  const executable = resolveInside(workspace.root, '', program);
  if (!executable || !existsSync(executable)) return { error: `${program} was not found in this workspace.` };
  const cwd = resolveInside(workspace.root, '', stage.cwd || '.') ?? workspace.root;
  if (!existsSync(cwd)) return { error: `The working directory ${stage.cwd || '.'} does not exist.` };
  return { executable, args, cwd };
}

/** The same, for a launch configuration, with the person's extra arguments appended. */
export function resolveLaunchCommand(
  workspace: EngineWorkspace,
  target: EngineTarget,
  launchId: string,
  extraArguments: string[],
): { executable: string; args: string[]; cwd: string } | { error: string } {
  const launch = target.launches.find((entry) => entry.id === launchId);
  if (!launch) return { error: `Target "${target.id}" declares no launch "${launchId}".` };
  if (extraArguments.length > 0 && !launch.acceptsArguments) {
    return { error: `${launch.label} does not take extra arguments.` };
  }
  const [program, ...args] = launch.command;
  const executable = resolveInside(workspace.root, '', program);
  if (!executable || !existsSync(executable)) return { error: `${program} was not found in this workspace.` };
  const cwd = resolveInside(workspace.root, '', launch.cwd || '.') ?? workspace.root;
  if (!existsSync(cwd)) return { error: `The working directory ${launch.cwd || '.'} does not exist.` };
  return { executable, args: [...args, ...extraArguments], cwd };
}

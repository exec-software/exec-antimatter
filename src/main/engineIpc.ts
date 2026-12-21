/**
 * IPC for the Nib Engine panel.
 *
 * The write channels here are the only way a stage or a launch ever starts, and every one of them
 * is reached from a click. `authorize` is still called with `writing: true` for those, because a
 * build writes to the repository and launches a process — it is not a read even though nothing in
 * Antimatter's own stores changes.
 */

import { ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { EngineWorkspace, TargetState } from '../api/engineWorkspace';
import type { EnginePipelineService } from './enginePipeline';
import { checkVersionGate, loadEngineWorkspace, targetState, type WorkspaceLoad } from './engineWorkspace';

interface Dependencies {
  authorize(event: IpcMainInvokeEvent, writing: boolean): void;
  window(): BrowserWindow | null;
  /** The language workspace root, so the panel follows the same folder as the NIL layer. */
  root(): string | null;
  pipeline: EnginePipelineService;
  /** Set by the panel so other main-process code can see which target is selected. */
  selected(id: string | null): void;
  /** Hands a file to the editor, which already knows how to open a workspace path. */
  openFile?(path: string, line: number | null): void;
}

const text = (value: unknown, label: string, max = 256): string => {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error(`${label} is required.`);
  return value;
};

/**
 * The workspace, cached until the open folder changes or someone asks for a reload.
 *
 * Staleness walks source trees, and the panel asks for it whenever it is shown. Re-reading the
 * manifest and re-walking `engine/` on every render would make opening the panel feel like a
 * build in itself.
 */
class WorkspaceCache {
  private load: WorkspaceLoad = { workspace: null, error: null, searched: '', openedAt: '', levelsUp: 0, suggestedTargetId: null };

  private forRoot: string | null = null;

  private states = new Map<string, TargetState>();

  constructor(private readonly root: () => string | null) {}

  current(refresh = false): WorkspaceLoad {
    const root = this.root();
    if (refresh || root !== this.forRoot) {
      this.forRoot = root;
      this.load = loadEngineWorkspace(root);
      this.states.clear();
    }
    return this.load;
  }

  workspace(): EngineWorkspace | null {
    return this.current().workspace;
  }

  state(targetId: string, refresh = false): TargetState | null {
    const workspace = this.current(refresh).workspace;
    if (!workspace) return null;
    const target = workspace.targets.find((entry) => entry.id === targetId);
    if (!target) return null;
    if (refresh) this.states.delete(targetId);
    const cached = this.states.get(targetId);
    if (cached) return cached;
    const state = targetState(workspace, target);
    this.states.set(targetId, state);
    return state;
  }

  /** After a build: its artifacts changed, so every cached judgement about them is wrong. */
  invalidate(): void {
    this.states.clear();
  }

  record(targetId: string, state: TargetState): void {
    this.states.set(targetId, state);
  }
}

export function registerNibEngineIpc(deps: Dependencies): { workspace(): WorkspaceLoad; state(id: string, refresh?: boolean): TargetState | null } {
  const cache = new WorkspaceCache(deps.root);

  const workspaceOrThrow = (): EngineWorkspace => {
    const load = cache.current();
    if (!load.workspace) {
      throw new Error(load.error
        ? `The Nib workspace manifest could not be read: ${load.error}`
        : 'No Nib workspace is open. Open a checkout whose root holds nib.workspace.nildata.');
    }
    return load.workspace;
  };

  ipcMain.handle('nib-engine:workspace', (event, refresh: unknown) => {
    deps.authorize(event, false);
    const load = cache.current(refresh === true);
    return {
      workspace: load.workspace,
      error: load.error,
      searched: load.searched,
      openedAt: load.openedAt,
      levelsUp: load.levelsUp,
      suggestedTargetId: load.suggestedTargetId,
      // Serialised here rather than in the renderer so the panel's first paint has everything.
      states: load.workspace ? load.workspace.targets.map((target) => cache.state(target.id)) : [],
    };
  });

  ipcMain.handle('nib-engine:target', (event, targetId: unknown, refresh: unknown) => {
    deps.authorize(event, false);
    workspaceOrThrow();
    const state = cache.state(text(targetId, 'A target id'), refresh === true);
    if (!state) throw new Error('This workspace declares no such target.');
    return state;
  });

  ipcMain.handle('nib-engine:select', (event, targetId: unknown) => {
    deps.authorize(event, false);
    deps.selected(typeof targetId === 'string' && targetId ? targetId : null);
    return true;
  });

  ipcMain.handle('nib-engine:version-gate', async (event, targetId: unknown) => {
    // Writing: it runs a script. A short, bounded one, but a script.
    deps.authorize(event, true);
    const workspace = workspaceOrThrow();
    const id = text(targetId, 'A target id');
    const target = workspace.targets.find((entry) => entry.id === id);
    if (!target) throw new Error('This workspace declares no such target.');
    const version = await checkVersionGate(workspace, target);
    const state = cache.state(id);
    if (state) cache.record(id, { ...state, version });
    return version;
  });

  ipcMain.handle('nib-engine:build', async (event, request: unknown) => {
    deps.authorize(event, true);
    const input = (request ?? {}) as Record<string, unknown>;
    const options: Record<string, number> = {};
    if (input.options && typeof input.options === 'object') {
      for (const [name, value] of Object.entries(input.options as Record<string, unknown>)) {
        if (typeof value === 'number') options[name] = value;
      }
    }
    const runs = await deps.pipeline.startStage({
      targetId: text(input.targetId, 'A target id'),
      stageId: text(input.stageId, 'A stage id'),
      includePrerequisites: input.includePrerequisites === true,
      options,
    });
    cache.invalidate();
    return runs.map((run) => run.id);
  });

  ipcMain.handle('nib-engine:launch', async (event, request: unknown) => {
    deps.authorize(event, true);
    const input = (request ?? {}) as Record<string, unknown>;
    const extra = Array.isArray(input.arguments)
      ? (input.arguments as unknown[]).filter((value): value is string => typeof value === 'string')
      : [];
    const run = await deps.pipeline.startLaunch({
      targetId: text(input.targetId, 'A target id'),
      launchId: text(input.launchId, 'A launch id'),
      arguments: extra,
    });
    cache.invalidate();
    return run.id;
  });

  ipcMain.handle('nib-engine:cancel', (event) => {
    deps.authorize(event, true);
    return deps.pipeline.cancel();
  });

  ipcMain.handle('nib-engine:state', (event) => {
    deps.authorize(event, false);
    return deps.pipeline.state();
  });

  ipcMain.handle('nib-engine:run', (event, runId: unknown) => {
    deps.authorize(event, false);
    return deps.pipeline.run(text(runId, 'A run id'));
  });

  /**
   * Open a file a diagnostic pointed at.
   *
   * The path came out of a capture group in a pattern the manifest declared, which means it came
   * from build output, which means it is not trustworthy as a path. It is resolved against the
   * workspace and refused if it lands outside — a compiler that printed `/etc/passwd:1` must not
   * turn into Antimatter opening it.
   */
  ipcMain.handle('nib-engine:open-diagnostic', (event, file: unknown, line: unknown) => {
    deps.authorize(event, false);
    const workspace = workspaceOrThrow();
    const value = text(file, 'A file path', 1024);
    const candidate = isAbsolute(value) ? resolve(value) : resolve(workspace.root, value);
    const within = (path: string): boolean => {
      const rest = relative(workspace.root, path);
      return rest === '' || (!rest.startsWith(`..${sep}`) && rest !== '..' && !isAbsolute(rest));
    };
    if (!within(candidate) || !existsSync(candidate)) throw new Error('That file is not in this workspace.');
    const real = realpathSync(candidate);
    if (!within(real)) throw new Error('That file is not in this workspace.');
    const at = typeof line === 'number' && Number.isSafeInteger(line) && line > 0 ? line : null;
    if (deps.openFile) {
      deps.openFile(real, at);
      return { opened: 'editor', path: real, line: at };
    }
    shell.showItemInFolder(real);
    return { opened: 'folder', path: real, line: at };
  });

  return {
    workspace: () => cache.current(),
    state: (id, refresh) => cache.state(id, refresh),
  };
}

export { WorkspaceCache };

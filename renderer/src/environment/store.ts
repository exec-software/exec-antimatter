import { useEffect, useSyncExternalStore } from 'react';
import type { Breakpoint, DebugState, FileEntry, RunState } from '../types';

/**
 * The environment's state: what is open, what is unsaved, and what is running.
 *
 * Outside React, like the plugin stores, because four separate regions read it — the tree, the
 * tabs, the toolbar and the floating assistant — and the assistant in particular is rendered in
 * a layer of its own so that it can sit over everything. There is no common ancestor to hang a
 * context on that would not also constrain where things can be drawn.
 */

export interface OpenFile {
  path: string;
  /** What is in the editor right now. */
  text: string;
  /** What was last read from or written to disk; the difference is the dirty flag. */
  saved: string;
  /** mtime at the last read or write, so a save can notice the file changed underneath. */
  modified: number;
  binary: boolean;
}

const NO_DEBUG: DebugState = {
  phase: 'stopped',
  reason: null,
  frames: [],
  variables: [],
  resolved: [],
  error: null,
};

export interface EnvironmentState {
  root: string;
  ready: boolean;
  /** Directory path → its children. Loaded a level at a time as things are expanded. */
  tree: Record<string, FileEntry[]>;
  expanded: string[];
  files: OpenFile[];
  activePath: string | null;
  /** Where the editor should scroll and flash, when something else chose the line. */
  reveal: { path: string; line: number } | null;
  breakpoints: Breakpoint[];
  command: string;
  run: RunState | null;
  nyBuilding: boolean;
  debug: DebugState;
  /** Console output since the last run started, as raw terminal bytes. */
  outputEpoch: number;
  busy: boolean;
  error: string;
}

const EMPTY: EnvironmentState = {
  root: '',
  ready: false,
  tree: {},
  expanded: [],
  files: [],
  activePath: null,
  reveal: null,
  breakpoints: [],
  command: '',
  run: null,
  nyBuilding: false,
  debug: NO_DEBUG,
  outputEpoch: 0,
  busy: false,
  error: '',
};

let state = EMPTY;
let wired = false;
let workspaceVersion = 0;
let openRequest = 0;
let runRequest = 0;
let nyBuildVersion = 0;
const commands = new Map<string, string>();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());
const set = (patch: Partial<EnvironmentState>) => {
  state = { ...state, ...patch };
  emit();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const api = () => window.electronAPI.environment;

const readable = (error: unknown): string =>
  (error as Error).message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');

export const active = (): OpenFile | null =>
  state.files.find((file) => file.path === state.activePath) ?? null;

export const isDirty = (file: OpenFile): boolean => file.text !== file.saved;

/** Paths whose editor buffers have not been written. Automatic restart treats these as blockers. */
export const dirtyFilePaths = (): string[] => state.files.filter(isDirty).map((file) => file.path);

/** Breakpoints for one file, which is what the editor gutter draws. */
export const breakpointsIn = (path: string): number[] =>
  state.breakpoints.filter((breakpoint) => breakpoint.file === path).map((breakpoint) => breakpoint.line);

/** Where execution is stopped, when it is stopped in the file on screen. */
export const pausedAt = (path: string): number | null => {
  if (state.debug.phase !== 'paused') return null;
  const frame = state.debug.frames.find((entry) => entry.id === state.debug.selectedFrameId) ?? state.debug.frames[0];
  return frame && frame.file === path ? frame.line : null;
};

const BREAKPOINTS_KEY = 'antimatter.environment.breakpoints';

/** Breakpoints outlive a session — losing them on every restart makes them not worth setting. */
function loadBreakpoints(root: string): Breakpoint[] {
  try {
    const stored = JSON.parse(localStorage.getItem(BREAKPOINTS_KEY) ?? '{}') as Record<string, Breakpoint[]>;
    return stored[root] ?? [];
  } catch {
    return [];
  }
}

function saveBreakpoints(root: string, breakpoints: Breakpoint[]): void {
  try {
    const stored = JSON.parse(localStorage.getItem(BREAKPOINTS_KEY) ?? '{}') as Record<string, Breakpoint[]>;
    localStorage.setItem(BREAKPOINTS_KEY, JSON.stringify({ ...stored, [root]: breakpoints }));
  } catch {
    // A browser that refuses storage is not a reason to refuse a breakpoint.
  }
}

export const actions = {
  /** Opens a directory as the environment. Null means "whatever the workspace already is". */
  async open(directory: string | null): Promise<void> {
    const opening = ++openRequest;
    set({ busy: true, error: '' });
    try {
      const { root, entries } = await api().open(directory);
      if (opening !== openRequest) return;
      if (root !== state.root) { workspaceVersion++; runRequest++; nyBuildVersion++; }
      set({
        root,
        ready: true,
        tree: { '': entries },
        expanded: [],
        // Files from another root are meaningless here.
        files: root === state.root ? state.files : [],
        activePath: root === state.root ? state.activePath : null,
        breakpoints: loadBreakpoints(root),
        run: root === state.root ? state.run : null,
        nyBuilding: root === state.root ? state.nyBuilding : false,
      });
    } catch (error) {
      if (opening === openRequest) set({ error: readable(error) });
    } finally {
      if (opening === openRequest) set({ busy: false });
    }
  },

  async reload(directory = ''): Promise<void> {
    try {
      const entries = await api().list(directory);
      set({ tree: { ...state.tree, [directory]: entries } });
    } catch (error) {
      set({ error: readable(error) });
    }
  },

  async toggleDirectory(path: string): Promise<void> {
    if (state.expanded.includes(path)) {
      set({ expanded: state.expanded.filter((entry) => entry !== path) });
      return;
    }
    set({ expanded: [...state.expanded, path] });
    if (!state.tree[path]) await actions.reload(path);
  },

  async openFile(path: string): Promise<void> {
    const version = workspaceVersion;
    const already = state.files.find((file) => file.path === path);
    if (already && !/\.nil$/i.test(path)) {
      set({ activePath: path });
      void actions.suggestCommand(path);
      return;
    }

    try {
      const content = await api().read(path);
      if (version !== workspaceVersion) return;
      const file: OpenFile = {
        path: content.path,
        text: content.text,
        saved: content.text,
        modified: content.modified,
        binary: content.binary,
      };
      set({ files: [...state.files.filter(entry => entry.path !== file.path), file], activePath: file.path, error: '' });
      void actions.suggestCommand(file.path);
    } catch (error) {
      if (version === workspaceVersion) set({ error: readable(error) });
    }
  },

  edit(path: string, text: string): void {
    set({ files: state.files.map((file) => (file.path === path ? { ...file, text } : file)) });
  },

  select(path: string): void {
    set({ activePath: path, reveal: null });
    void actions.suggestCommand(path);
  },

  /** Opens a file at a line — how the call stack and the assistant point at code. */
  async reveal(path: string, line: number): Promise<void> {
    const version = workspaceVersion;
    await actions.openFile(path);
    if (version === workspaceVersion && state.files.some(file => file.path === path)) set({ activePath: path, reveal: { path, line } });
  },

  clearReveal(): void {
    if (state.reveal) set({ reveal: null });
  },

  close(path: string): void {
    const remaining = state.files.filter((file) => file.path !== path);
    set({
      files: remaining,
      activePath: state.activePath === path ? remaining[remaining.length - 1]?.path ?? null : state.activePath,
    });
  },

  async save(path?: string): Promise<boolean> {
    const file = path ? state.files.find((entry) => entry.path === path) : active();
    if (!file || file.binary) return false;
    const root = state.root;

    try {
      if (!await api().unchanged(file.path, file.modified)) throw new Error(`${file.path} changed on disk. Reopen it or reconcile the changes before saving.`);
      if (root !== state.root) return false;
      const written = await api().write(file.path, file.text);
      if (root !== state.root) return false;
      set({
        files: state.files.map((entry) =>
          entry.path === file.path ? { ...entry, saved: written.text, modified: written.modified } : entry
        ),
        error: '',
      });
      return true;
    } catch (error) {
      set({ error: readable(error) });
      return false;
    }
  },

  async create(path: string, kind: 'file' | 'directory'): Promise<void> {
    try {
      const entry = await api().create(path, kind);
      const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      await actions.reload(parent);
      if (kind === 'file') await actions.openFile(entry.path);
    } catch (error) {
      set({ error: readable(error) });
    }
  },

  async rename(from: string, to: string): Promise<void> {
    try {
      await api().rename(from, to);
      const parent = to.includes('/') ? to.slice(0, to.lastIndexOf('/')) : '';
      await actions.reload(parent);
      if (parent !== '') await actions.reload('');
      set({
        files: state.files.map((file) => (file.path === from ? { ...file, path: to } : file)),
        activePath: state.activePath === from ? to : state.activePath,
      });
    } catch (error) {
      set({ error: readable(error) });
    }
  },

  async remove(path: string): Promise<void> {
    try {
      await api().remove(path);
      const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      await actions.reload(parent);
      actions.close(path);
    } catch (error) {
      set({ error: readable(error) });
    }
  },

  setCommand(command: string): void {
    if (state.activePath) commands.set(`${state.root}:${state.activePath}`, command);
    set({ command });
  },

  async suggestCommand(path: string): Promise<void> {
    const root = state.root;
    try {
      const command = commands.get(`${root}:${path}`) ?? await api().suggestCommand(path);
      if (state.root === root && state.activePath === path) set({ command });
    } catch {
      // A guess that fails is not worth reporting; the field is editable.
    }
  },

  /** Saves the open file first: running the previous version is a special kind of maddening. */
  async saveAll(): Promise<boolean> {
    const version = workspaceVersion;
    for (const file of state.files.filter(isDirty)) {
      if (version !== workspaceVersion || state.busy || !await actions.save(file.path)) return false;
    }
    return version === workspaceVersion && !state.busy;
  },

  async run(): Promise<void> {
    if (state.nyBuilding || state.busy) return;
    const request = ++runRequest;
    const version = workspaceVersion;
    const root = state.root;
    const command = state.command;
    const file = active();
    if (!await actions.saveAll()) return;
    if (version !== workspaceVersion || request !== runRequest || root !== state.root) return;
    if (!command.trim()) {
      set({ error: 'There is no command to run. Type one in the toolbar.' });
      return;
    }

    const ny = !!file && /\.(ny|nil)$/i.test(file.path) && command === `ny run ${JSON.stringify(file.path)}`;
    const compilesNy = ny && /\.ny$/i.test(file!.path);
    const current = () => version === workspaceVersion && request === runRequest && root === state.root;
    const buildToken = compilesNy ? actions.setNyBuilding(true) : undefined;
    try {
      set({ outputEpoch: state.outputEpoch + 1, error: '' });
      const run = ny ? await window.electronAPI.ny.run(file!.path) : await api().run(command, file?.path ?? command);
      if (current()) set({ run });
    } catch (error) {
      if (current()) set({ error: readable(error) });
    } finally {
      if (current() && compilesNy) actions.setNyBuilding(false, buildToken);
    }
  },

  async stop(): Promise<void> {
    runRequest++;
    nyBuildVersion++;
    set({ nyBuilding: false });
    try { await Promise.all([window.electronAPI.ny.cancel(), api().stop()]); }
    catch (error) { set({ error: readable(error) }); }
  },

  setNyBuilding(nyBuilding: boolean, token?: number): number {
    if (nyBuilding) { nyBuildVersion++; set({ nyBuilding: true }); }
    else if (token === undefined || token === nyBuildVersion) set({ nyBuilding: false });
    return nyBuildVersion;
  },

  toggleBreakpoint(path: string, line: number): void {
    const has = state.breakpoints.some((entry) => entry.file === path && entry.line === line);
    const next = has
      ? state.breakpoints.filter((entry) => !(entry.file === path && entry.line === line))
      : [...state.breakpoints, { file: path, line }];

    set({ breakpoints: next });
    saveBreakpoints(state.root, next);
    // A live session takes them immediately; otherwise they are applied when one starts.
    const version = workspaceVersion;
    if (state.debug.phase !== 'stopped') void api().debugBreakpoints(next).catch((error) => {
      if (version === workspaceVersion && state.debug.phase !== 'stopped') set({ error: readable(error) });
    });
  },

  clearBreakpoints(): void {
    set({ breakpoints: [] });
    saveBreakpoints(state.root, []);
    const version = workspaceVersion;
    if (state.debug.phase !== 'stopped') void api().debugBreakpoints([]).catch((error) => {
      if (version === workspaceVersion && state.debug.phase !== 'stopped') set({ error: readable(error) });
    });
  },

  async debug(): Promise<void> {
    if (state.busy || state.nyBuilding) return;
    const version = workspaceVersion;
    const file = active();
    if (!file) {
      set({ error: 'Open a file to debug.' });
      return;
    }
    if (!await actions.saveAll()) return;
    if (version !== workspaceVersion) return;

    try {
      set({ outputEpoch: state.outputEpoch + 1, error: '' });
      const debugState = await api().debugStart(file.path, state.breakpoints);
      if (version === workspaceVersion) set({ debug: debugState });
    } catch (error) {
      if (version === workspaceVersion) set({ error: readable(error) });
    }
  },

  async step(which: 'resume' | 'stepOver' | 'stepInto' | 'stepOut'): Promise<void> {
    try {
      set({ debug: await api()[which]() });
    } catch (error) {
      set({ error: readable(error) });
    }
  },

  async debugStop(): Promise<void> {
    await api().debugStop();
  },

  async debugPause(): Promise<void> {
    try { set({ debug: await api().pause() }); }
    catch (error) { set({ error: readable(error) }); }
  },

  async selectDebugFrame(frameId: string): Promise<void> {
    try {
      const debug = await api().selectFrame(frameId);
      set({ debug });
      const frame = debug.frames.find((entry) => entry.id === frameId);
      if (frame?.file && !frame.file.startsWith('/') && !frame.file.startsWith('node:')) {
        await actions.reveal(frame.file, frame.line);
      }
    } catch (error) { set({ error: readable(error) }); }
  },

  clearError(): void {
    set({ error: '' });
  },
};

/** Subscribes once to the streams the main process pushes. */
function wire(): void {
  if (wired) return;
  wired = true;

  window.electronAPI.onEnvironmentExit((exit) => {
    if (exit.source === 'run') {
      set({ run: state.run ? { ...state.run, exit: { code: exit.code, signal: exit.signal } } : null });
    }
  });

  window.electronAPI.onDebugState((next) => {
    set({ debug: next });
    // Stopping somewhere is only useful if you are shown where — but only for a file in this
    // tree. A frame inside Node's own module loader is not something to try to open.
    const frame = next.frames.find((entry) => entry.id === next.selectedFrameId) ?? next.frames[0];
    const ours = frame?.file && !frame.file.startsWith('/') && !frame.file.startsWith('node:');
    if (next.phase === 'paused' && ours) void actions.reveal(frame.file, frame.line);
  });
}

export function useEnvironment(): EnvironmentState {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    wire();
    if (!state.ready && !state.busy) void actions.open(null);
  }, []);
  return snapshot;
}

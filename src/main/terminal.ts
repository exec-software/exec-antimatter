import { readlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import type { IPty } from 'node-pty';

/**
 * Terminal sessions.
 *
 * A real pty rather than a pipe: without one, a shell has no line editing, no job control, no
 * colour, and anything that draws — top, vim, a progress bar — either refuses or writes garbage.
 * The cost is one native module, which is why it is the only one in the tree.
 *
 * That module is loaded on first use rather than at startup. It is compiled against Electron's
 * own ABI, so a stale build is a real possibility on a fresh checkout — and when it happens it
 * should break the terminal panel with a sentence about what to run, not take the app down
 * before the window opens.
 *
 * Sessions outlive the panel on purpose. Hiding a terminal and finding a dead shell when you
 * come back is the single most annoying thing a terminal can do, so closing the tool window
 * detaches from the session and leaves the shell running.
 */

export interface SessionInfo {
  id: string;
  shell: string;
  cwd: string;
  cols: number;
  rows: number;
  startedAt: number;
  /** Set once the shell has exited; the session stays listed so the panel can say why. */
  exit: { code: number; signal?: number } | null;
}

interface Session extends SessionInfo {
  pty: IPty;
  /** Replayed when a panel attaches, so reopening the window is not an empty screen. */
  scrollback: string[];
}

export interface TerminalEvents {
  onData(id: string, data: string): void;
  onExit(id: string, exit: { code: number; signal?: number }): void;
}

/** Enough history to fill a large panel on reattach without holding a session's whole life. */
const SCROLLBACK_CHARS = 200_000;
/** Nobody needs more than this open, and a runaway caller should hit a wall rather than the OOM killer. */
const MAX_SESSIONS = 8;

const sessions = new Map<string, Session>();
let events: TerminalEvents | null = null;
let pty: typeof import('node-pty') | null = null;

async function ptyModule(): Promise<typeof import('node-pty')> {
  if (pty) return pty;
  try {
    pty = await import('node-pty');
  } catch (error) {
    throw new Error(
      `The terminal needs node-pty, which did not load: ${(error as Error).message}. ` +
        `It is compiled against Electron's ABI — run "npm run rebuild:native" to rebuild it.`
    );
  }
  return pty;
}

export const connect = (handlers: TerminalEvents): void => {
  events = handlers;
};

/** The user's own shell, because that is the one their dotfiles configure. */
function defaultShell(): string {
  if (process.platform === 'win32') return process.env.COMSPEC || 'powershell.exe';
  return process.env.SHELL || '/bin/bash';
}

/**
 * Electron sets variables that make a shell behave strangely — ELECTRON_RUN_AS_NODE in
 * particular turns any `electron` the user runs into a bare node. The shell gets a clean copy.
 */
function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key === 'ELECTRON_RUN_AS_NODE' || key.startsWith('ELECTRON_OVERRIDE')) continue;
    env[key] = value;
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  return env;
}

/**
 * Where the shell is now. It started somewhere, then the first `cd` made that a lie, and a
 * terminal header showing the wrong directory is worse than one showing none.
 */
function liveCwd(session: Session): string {
  if (process.platform !== 'linux') return session.cwd;
  try {
    return readlinkSync(`/proc/${session.pty.pid}/cwd`);
  } catch {
    // The shell is gone, or /proc is not there; the directory it opened in is still true enough.
    return session.cwd;
  }
}

const publicInfo = (session: Session): SessionInfo => ({
  id: session.id,
  shell: session.shell,
  cwd: session.exit ? session.cwd : liveCwd(session),
  cols: session.cols,
  rows: session.rows,
  startedAt: session.startedAt,
  exit: session.exit,
});

export async function create(options: { cwd?: string | null; cols?: number; rows?: number }): Promise<SessionInfo> {
  if (sessions.size >= MAX_SESSIONS) {
    throw new Error(`Antimatter already has ${MAX_SESSIONS} terminals open.`);
  }

  const shell = defaultShell();
  const cwd = options.cwd || homedir();
  const cols = Math.max(2, Math.round(options.cols ?? 80));
  const rows = Math.max(2, Math.round(options.rows ?? 24));
  const id = `term-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const process_ = (await ptyModule()).spawn(shell, [], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd,
    env: shellEnv(),
  });

  const session: Session = {
    id,
    shell,
    cwd,
    cols,
    rows,
    startedAt: Date.now(),
    exit: null,
    pty: process_,
    scrollback: [],
  };
  sessions.set(id, session);

  process_.onData((data) => {
    session.scrollback.push(data);
    // Trim from the front by whole chunks; slicing mid-escape-sequence would corrupt the replay.
    let total = session.scrollback.reduce((sum, chunk) => sum + chunk.length, 0);
    while (total > SCROLLBACK_CHARS && session.scrollback.length > 1) {
      total -= session.scrollback.shift()!.length;
    }
    events?.onData(id, data);
  });

  process_.onExit(({ exitCode, signal }) => {
    session.exit = { code: exitCode, signal };
    events?.onExit(id, session.exit);
  });

  return publicInfo(session);
}

export const list = (): SessionInfo[] => [...sessions.values()].map(publicInfo);

/** The session's output so far, so an attaching panel shows what it missed. */
export const history = (id: string): string => sessions.get(id)?.scrollback.join('') ?? '';

export function write(id: string, data: string): void {
  const session = sessions.get(id);
  if (session && !session.exit) session.pty.write(data);
}

export function resize(id: string, cols: number, rows: number): void {
  const session = sessions.get(id);
  if (!session || session.exit) return;

  const nextCols = Math.max(2, Math.round(cols));
  const nextRows = Math.max(2, Math.round(rows));
  if (nextCols === session.cols && nextRows === session.rows) return;

  session.cols = nextCols;
  session.rows = nextRows;
  // A pty whose process has gone throws on resize; the exit event may not have landed yet.
  try {
    session.pty.resize(nextCols, nextRows);
  } catch {
    // The shell is on its way out; the exit event will tidy up.
  }
}

export function kill(id: string): void {
  const session = sessions.get(id);
  if (!session) return;

  try {
    if (!session.exit) session.pty.kill();
  } catch {
    // Already gone.
  }
  sessions.delete(id);
}

export function shutdown(): void {
  for (const id of [...sessions.keys()]) kill(id);
}

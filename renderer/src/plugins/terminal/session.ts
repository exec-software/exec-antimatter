import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

/**
 * The terminal that survives its panel.
 *
 * xterm keeps its screen, scrollback and cursor in the DOM node it was opened on, and React
 * unmounts that node every time the tool window is hidden or floated. So the terminal is created
 * once against a detached host element and that element is moved between mount points — the
 * session is never rebuilt, which is what makes hiding the panel free and reopening it instant.
 */

export const FONT_STACK =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

/**
 * Clay, extended to the sixteen colours a terminal has to have. The first eight are the app's
 * own ink and accents where they fit; the rest are the conventional bright pairs, because
 * programs choose these by number and a reader expects red to look like red.
 */
export const THEME = {
  background: '#0f0f0f',
  foreground: '#ece9e5',
  cursor: '#f2661a',
  cursorAccent: '#0f0f0f',
  selectionBackground: '#f2661a40',
  black: '#141414',
  red: '#e05252',
  green: '#33b7a6',
  yellow: '#e0a23c',
  blue: '#5a9fd4',
  magenta: '#c678dd',
  cyan: '#4fd1bf',
  white: '#9c9893',
  brightBlack: '#6e6a65',
  brightRed: '#ff6b6b',
  brightGreen: '#4fd1bf',
  brightYellow: '#ffc857',
  brightBlue: '#7ab8e8',
  brightMagenta: '#d99ae8',
  brightCyan: '#7fe3d6',
  brightWhite: '#ece9e5',
};

export interface TerminalSession {
  id: string;
  term: Terminal;
  fit: FitAddon;
  /** Lives outside React's tree; panels adopt it and hand it back. */
  host: HTMLDivElement;
  shell: string;
  cwd: string;
  exited: { code: number; signal?: number } | null;
}

let session: TerminalSession | null = null;
let starting: Promise<TerminalSession> | null = null;
const listeners = new Set<() => void>();

export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const announce = () => listeners.forEach((listener) => listener());

export const current = (): TerminalSession | null => session;

/** Wired once for the life of the window: output and exits arrive here whoever is looking. */
let wired = false;
function wire() {
  if (wired) return;
  wired = true;

  window.electronAPI.onTerminalData(({ id, data }) => {
    if (session?.id === id) session.term.write(data);
  });
  window.electronAPI.onTerminalExit((exit) => {
    const live = session;
    if (live?.id !== exit.id) return;
    live.exited = { code: exit.code, signal: exit.signal };
    live.term.write(`\r\n\x1b[38;5;244m[${live.shell} exited with ${exit.code}]\x1b[0m\r\n`);
    announce();
  });
}

export async function start(cwd: string | null): Promise<TerminalSession> {
  if (session && !session.exited) return session;
  if (starting) return starting;

  starting = (async () => {
    wire();
    if (session) {
      // Restarting after an exit: the old screen goes with the old shell.
      await window.electronAPI.terminal.kill(session.id).catch(() => {});
      session.term.dispose();
      session = null;
    }

    const term = new Terminal({
      fontFamily: FONT_STACK,
      fontSize: 12,
      lineHeight: 1.25,
      theme: THEME,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      // The panel paints its own background, so the canvas can sit on it.
      allowTransparency: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);

    const host = document.createElement('div');
    host.style.width = '100%';
    host.style.height = '100%';
    term.open(host);

    // Reloading the window must not orphan a shell. The pty lives in the main process, so an
    // existing session is adopted and replayed rather than replaced — reload and your shell,
    // your scrollback and whatever is still running are all where you left them.
    const running = (await window.electronAPI.terminal.list())
      .filter((entry) => !entry.exit)
      .sort((a, b) => a.startedAt - b.startedAt);
    const [adopt, ...orphans] = running;
    // Anything beyond the first predates adoption and has no way to be reached; let it go.
    for (const orphan of orphans) await window.electronAPI.terminal.kill(orphan.id).catch(() => {});

    const info = adopt ?? (await window.electronAPI.terminal.create({ cwd, cols: term.cols, rows: term.rows }));
    if (adopt) term.write(await window.electronAPI.terminal.history(adopt.id));

    term.onData((data) => void window.electronAPI.terminal.write(info.id, data));
    term.onResize(({ cols, rows }) => void window.electronAPI.terminal.resize(info.id, cols, rows));

    const started: TerminalSession = { id: info.id, term, fit, host, shell: info.shell, cwd: info.cwd, exited: null };
    session = started;
    announce();
    return started;
  })().finally(() => {
    starting = null;
  });

  return starting;
}

/** Ends the shell and forgets the screen, so the next open is a fresh one. */
export async function reset(): Promise<void> {
  if (!session) return;
  const { id, term } = session;
  session = null;
  announce();
  term.dispose();
  await window.electronAPI.terminal.kill(id).catch(() => {});
}

import { createServer } from 'node:net';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import type { IPty } from 'node-pty';

/**
 * A debugger, not a debugger-shaped toolbar.
 *
 * Node ships the V8 inspector, which is the same protocol Chrome DevTools speaks, so a real
 * debugger here is a WebSocket and a dozen commands rather than a new engine: spawn with
 * --inspect-brk, set breakpoints by file URL, and read call frames and scopes back when it
 * stops. Stepping, locals and the call stack are the actual thing.
 *
 * It is JavaScript only, and says so. Python would want debugpy and the DAP, which is a
 * different protocol and a second implementation; a Step button that silently does nothing for
 * a .py file would be worse than one that explains why it is off.
 */

const DEBUGGABLE = new Set(['.js', '.mjs', '.cjs']);

export const debuggable = (path: string): boolean => DEBUGGABLE.has(extname(path).toLowerCase());

export interface Frame {
  id: string;
  name: string;
  /** Workspace-relative when the file is inside the root, absolute when it is not. */
  file: string;
  line: number;
  column: number;
}

export interface Variable {
  name: string;
  value: string;
  type: string;
}

export interface Breakpoint {
  file: string;
  line: number;
}

export type DebugPhase = 'starting' | 'running' | 'paused' | 'stopped';

export interface DebugState {
  phase: DebugPhase;
  reason: string | null;
  frames: Frame[];
  variables: Variable[];
  /** Where breakpoints actually landed: V8 moves them to the next executable line. */
  resolved: Breakpoint[];
  error: string | null;
}

export interface DebugEvents {
  onState(state: DebugState): void;
  onData(data: string): void;
  onExit(exit: { code: number; signal?: number }): void;
}

interface Session {
  socket: WebSocket;
  pty: IPty;
  root: string;
  nextId: number;
  pending: Map<number, { resolve(value: any): void; reject(error: Error): void }>;
  state: DebugState;
  /**
   * scriptId → url, built from Debugger.scriptParsed.
   *
   * A call frame carries a url field, and for a CommonJS module it comes back empty — which is
   * how a stack ends up reading ":9" with no file. The scriptParsed events always have it, so
   * the map is the reliable answer and the frame's own url is only a fallback.
   */
  scripts: Map<string, string>;
  /**
   * --inspect-brk halts on the first statement, which is how breakpoints get set before any code
   * runs. Nobody asked to stop there, so the first halt is resumed straight through and the
   * session starts where the person actually put a breakpoint.
   */
  skipEntry: boolean;
}

let events: DebugEvents | null = null;
let session: Session | null = null;

export const connect = (handlers: DebugEvents): void => {
  events = handlers;
};

export const state = (): DebugState =>
  session?.state ?? { phase: 'stopped', reason: null, frames: [], variables: [], resolved: [], error: null };

const publish = (patch: Partial<DebugState>) => {
  if (!session) return;
  session.state = { ...session.state, ...patch };
  events?.onState(session.state);
};

/** An ephemeral port, asked for and released, so two debug runs never collide. */
const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => done(port));
    });
  });

/** The inspector takes a moment to bind after the process starts. */
async function inspectorUrl(port: number, timeoutMs = 8000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response';

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(600) });
      const targets = (await response.json()) as { webSocketDebuggerUrl?: string }[];
      const url = targets.find((target) => target.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
      if (url) return url;
      lastError = 'the process is up but exposes no debugger target';
    } catch (error) {
      lastError = (error as Error).message;
    }
    await new Promise((wait) => setTimeout(wait, 120));
  }
  throw new Error(`The Node inspector never came up on port ${port} (${lastError}).`);
}

function send(method: string, params: Record<string, unknown> = {}): Promise<any> {
  if (!session) return Promise.reject(new Error('nothing is being debugged'));
  const id = session.nextId++;
  return new Promise((done, fail) => {
    session!.pending.set(id, { resolve: done, reject: fail });
    session!.socket.send(JSON.stringify({ id, method, params }));
  });
}

/** A relative path for anything under the root, so the UI can match it to an open tab. */
function displayPath(root: string, url: string): string {
  if (!url.startsWith('file://')) return url;
  try {
    const absolute = fileURLToPath(url);
    const rel = relative(root, absolute);
    return rel && !rel.startsWith('..') ? rel.split(sep).join('/') : absolute;
  } catch {
    return url;
  }
}

/** V8 gives a preview of each value; this is the one-line form a variables pane wants. */
function describe(value: any): string {
  if (!value) return 'undefined';
  if (value.type === 'string') return JSON.stringify(value.value ?? '');
  if (value.unserializableValue) return String(value.unserializableValue);
  if ('value' in value && value.type !== 'object') return String(value.value);
  return value.description ?? value.className ?? value.type;
}

/** The locals of the frame we stopped in — the answer to "what is it, right now". */
async function localsOf(frame: any): Promise<Variable[]> {
  const local = (frame.scopeChain ?? []).find((scope: any) => scope.type === 'local');
  if (!local?.object?.objectId) return [];

  const result = await send('Runtime.getProperties', {
    objectId: local.object.objectId,
    ownProperties: true,
    generatePreview: true,
  });

  return (result.result ?? [])
    .filter((property: any) => property.value)
    .slice(0, 100)
    .map((property: any) => ({
      name: property.name,
      value: describe(property.value),
      type: property.value.type,
    }));
}

async function onPaused(payload: any): Promise<void> {
  if (!session) return;

  // The entry halt: no breakpoint was hit, and we have not run anything yet. Carry on.
  if (session.skipEntry && !(payload.hitBreakpoints ?? []).length) {
    session.skipEntry = false;
    void send('Debugger.resume');
    return;
  }
  session.skipEntry = false;

  const callFrames = payload.callFrames ?? [];

  const frames: Frame[] = callFrames.slice(0, 40).map((frame: any, index: number) => ({
    id: frame.callFrameId ?? String(index),
    name: frame.functionName || '(anonymous)',
    file: displayPath(session!.root, session!.scripts.get(frame.location?.scriptId) || frame.url || ''),
    line: (frame.location?.lineNumber ?? 0) + 1,
    column: (frame.location?.columnNumber ?? 0) + 1,
  }));

  let variables: Variable[] = [];
  try {
    variables = callFrames[0] ? await localsOf(callFrames[0]) : [];
  } catch {
    // A frame can go stale if the program is resumed while we are asking; not worth failing over.
  }

  publish({ phase: 'paused', reason: payload.reason ?? 'paused', frames, variables });
}

export interface DebugSpec {
  /** Absolute path of the file to run. */
  file: string;
  root: string;
  breakpoints: Breakpoint[];
  /** Arguments after the script, for a program that takes some. */
  args?: string[];
}

export async function start(spec: DebugSpec): Promise<DebugState> {
  await stop();

  if (!debuggable(spec.file)) {
    throw new Error(
      `Stepping is only wired for JavaScript (.js, .mjs, .cjs) — ${extname(spec.file) || 'this file'} has no ` +
        `debug adapter here yet. Run it instead; the output still comes back.`
    );
  }

  const pty = await import('node-pty');
  const port = await freePort();

  const child = pty.spawn(
    process.execPath,
    [`--inspect-brk=${port}`, spec.file, ...(spec.args ?? [])],
    {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd: spec.root,
      // ELECTRON_RUN_AS_NODE turns Electron's own binary into plain Node, so a machine with no
      // system Node still debugs — the same trick the MCP servers are spawned with.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', TERM: 'xterm-256color', FORCE_COLOR: '1' } as Record<string, string>,
    }
  );

  child.onData((data) => events?.onData(data));
  child.onExit(({ exitCode, signal }) => {
    events?.onExit({ code: exitCode, signal });
    if (session?.pty === child) {
      publish({ phase: 'stopped', reason: null, frames: [], variables: [] });
      session.socket.close();
      session = null;
    }
  });

  let url: string;
  try {
    url = await inspectorUrl(port);
  } catch (error) {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
    throw error;
  }

  const socket = new WebSocket(url);
  session = {
    socket,
    pty: child,
    root: resolve(spec.root),
    nextId: 1,
    pending: new Map(),
    state: { phase: 'starting', reason: null, frames: [], variables: [], resolved: [], error: null },
    scripts: new Map(),
    skipEntry: true,
  };

  socket.on('message', (raw: WebSocket.RawData) => {
    let message: any;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (message.id && session?.pending.has(message.id)) {
      const waiting = session.pending.get(message.id)!;
      session.pending.delete(message.id);
      message.error ? waiting.reject(new Error(message.error.message ?? 'inspector error')) : waiting.resolve(message.result);
      return;
    }

    if (message.method === 'Debugger.scriptParsed' && session) {
      const { scriptId, url } = message.params ?? {};
      if (scriptId && url) session.scripts.set(scriptId, url);
    }
    if (message.method === 'Debugger.paused') void onPaused(message.params);
    if (message.method === 'Debugger.resumed') publish({ phase: 'running', reason: null, frames: [], variables: [] });

    /**
     * Node does not exit while a debugger is attached — it prints "Waiting for the debugger to
     * disconnect" and sits there. So when it says it has finished, we let go, and the process
     * ends with its real exit code instead of hanging with the Debug button greyed out.
     */
    if (message.method === 'NodeRuntime.waitingForDisconnect' || message.method === 'Runtime.executionContextDestroyed') {
      try {
        session?.socket.close();
      } catch {
        /* already closing */
      }
    }
  });

  socket.on('error', (error: Error) => publish({ error: error.message }));

  await new Promise<void>((done, fail) => {
    socket.once('open', () => done());
    socket.once('error', fail);
  });

  await send('Runtime.enable');
  await send('Debugger.enable');
  // Node-specific, and the whole reason a finished program can exit: it tells us when it is
  // done rather than leaving us to guess from the output.
  await send('NodeRuntime.notifyWhenWaitingForDisconnect', { enabled: true }).catch(() => {
    // An older Node without the domain. Runtime.executionContextDestroyed covers it.
  });
  // A breakpoint in a .py file is not V8's business; passing it along would have it echoed back
  // as "resolved" in a session that can never hit it.
  const resolved = await applyBreakpoints(spec.breakpoints.filter((entry) => debuggable(entry.file)));

  publish({ phase: 'running', resolved });
  // --inspect-brk holds at the first line until this; breakpoints are in place by now.
  await send('Runtime.runIfWaitingForDebugger');

  return state();
}

/**
 * Sets every breakpoint from scratch and reports where they landed. V8 moves a breakpoint to the
 * next executable line, which is why the UI draws the resolved position rather than the asked-for
 * one — a marker sitting on a blank line that never fires is a bug report waiting to happen.
 */
export async function applyBreakpoints(breakpoints: Breakpoint[]): Promise<Breakpoint[]> {
  if (!session) return [];

  const resolved: Breakpoint[] = [];
  for (const breakpoint of breakpoints.filter((entry) => debuggable(entry.file))) {
    const absolute = resolve(session.root, breakpoint.file);
    try {
      const result = await send('Debugger.setBreakpointByUrl', {
        url: pathToFileURL(absolute).toString(),
        lineNumber: Math.max(0, breakpoint.line - 1),
        columnNumber: 0,
      });
      const location = result.locations?.[0];
      resolved.push({
        file: breakpoint.file,
        line: location ? location.lineNumber + 1 : breakpoint.line,
      });
    } catch {
      // An unresolvable breakpoint is not fatal: the file may not be loaded yet.
      resolved.push(breakpoint);
    }
  }

  publish({ resolved });
  return resolved;
}

const step = async (method: string): Promise<DebugState> => {
  if (session?.state.phase !== 'paused') return state();
  await send(method);
  return state();
};

export const resume = () => step('Debugger.resume');
export const stepOver = () => step('Debugger.stepOver');
export const stepInto = () => step('Debugger.stepInto');
export const stepOut = () => step('Debugger.stepOut');

/** Evaluates an expression in the frame we are stopped in — the point of stopping there. */
export async function evaluate(expression: string, frameId?: string): Promise<string> {
  if (!session || session.state.phase !== 'paused') throw new Error('Nothing is paused.');
  const frame = frameId ?? session.state.frames[0]?.id;
  if (!frame) throw new Error('There is no frame to evaluate in.');

  const result = await send('Debugger.evaluateOnCallFrame', {
    callFrameId: frame,
    expression,
    returnByValue: false,
    generatePreview: true,
  });
  if (result.exceptionDetails) return result.exceptionDetails.exception?.description ?? 'threw';
  return describe(result.result);
}

export async function stop(): Promise<void> {
  if (!session) return;
  const { socket, pty } = session;
  session = null;

  try {
    socket.close();
  } catch {
    /* already closing */
  }
  try {
    pty.kill();
  } catch {
    /* already gone */
  }
  events?.onState({ phase: 'stopped', reason: null, frames: [], variables: [], resolved: [], error: null });
}

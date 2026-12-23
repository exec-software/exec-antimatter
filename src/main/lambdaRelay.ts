/**
 * The relay: one socket, whichever instance got there first.
 *
 * See `src/api/lambdaRelay.ts` for what this is for and why it is not a network. This file is
 * the mechanism.
 *
 * ## Election
 *
 * Every instance tries to bind the socket. One succeeds and becomes the hub; the rest get
 * EADDRINUSE and connect to it as clients. When the hub quits, its clients see the connection
 * close and all race to bind again -- one wins, the others connect to the new one. There is no
 * co-ordination and none is needed, because the kernel already serialises `bind`.
 *
 * A socket file left behind by a crash looks exactly like a live hub to `bind` and like nothing
 * at all to `connect`. So a failed connect means the file is stale: unlink it and try to bind.
 * Doing it in that order is what makes a crash self-healing rather than permanently wedged.
 *
 * ## Delivery
 *
 * The hub relays to every client except the one it came from, and to its own windows. A client
 * writes to the hub and lets the hub do that. Same-instance delivery is **not** this file's
 * job -- `BroadcastChannel` already carries a value between windows of one instance, and doing
 * it here as well would deliver everything twice.
 */
import { randomBytes } from 'node:crypto';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';
import { RELAY_SOCKET_NAME, type Relayed, type RelayStatus } from '../api/lambdaRelay';

/** Newline-delimited JSON. A value with a newline in it is still fine: JSON escapes them. */
const LINE = '\n';

export function relaySocketPath(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32') return `\\\\.\\pipe\\${RELAY_SOCKET_NAME}`;
  /*
    The runtime directory when there is one: it is per-user, already private, and cleared at
    logout, which is exactly the lifetime a relay socket wants. Falling back to the temp
    directory is correct but shared, so the name carries the user id to keep two people on one
    machine from meeting.
  */
  const runtime = env.XDG_RUNTIME_DIR;
  if (runtime) return join(runtime, RELAY_SOCKET_NAME);
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  return join(tmpdir(), `${uid}-${RELAY_SOCKET_NAME}`);
}

/**
 * Split a stream into lines, keeping whatever is left over.
 *
 * Its own function because it is the one piece here with an off-by-one worth testing: a message
 * can arrive in two packets, and a reader that treats each packet as a message loses both.
 */
export function readLines(buffer: string, chunk: string): { lines: string[]; rest: string } {
  const all = buffer + chunk;
  const parts = all.split(LINE);
  const rest = parts.pop() ?? '';
  return { lines: parts.filter((line) => line.trim().length > 0), rest };
}

export interface Relay {
  send(relayed: Relayed): void;
  status(): RelayStatus;
  stop(): Promise<void>;
}

export function startRelay(options: {
  path?: string;
  /** Called with anything that arrived from another instance. */
  deliver(relayed: Relayed): void;
  /** Overridable so a test does not wait seconds. */
  retryMs?: number;
}): Relay {
  const path = options.path ?? relaySocketPath();
  const retryMs = options.retryMs ?? 1000;
  const instance = `i-${randomBytes(4).toString('hex')}`;

  let role: RelayStatus['role'] = 'alone';
  let trouble: string | undefined;
  let server: Server | null = null;
  let upstream: Socket | null = null;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const clients = new Set<Socket>();

  const later = (run: () => void) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, retryMs);
    timer.unref?.();
  };

  const hold = (socket: Socket, onLine: (line: string) => void, onGone: () => void) => {
    let rest = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      const read = readLines(rest, chunk);
      rest = read.rest;
      for (const line of read.lines) onLine(line);
    });
    socket.on('error', () => { /* a peer going away is ordinary, not an error to report */ });
    socket.on('close', onGone);
  };

  const accept = (line: string, from: Socket | null) => {
    let relayed: Relayed;
    try {
      relayed = JSON.parse(line) as Relayed;
    } catch {
      return; // A peer that cannot write JSON is not worth tearing the relay down for.
    }
    if (!relayed || typeof relayed.channel !== 'string') return;
    // Our own echo, which happens when a client writes to a hub that writes back.
    if (relayed.origin === instance) return;
    if (role === 'hub') {
      for (const client of clients) if (client !== from) write(client, line);
    }
    options.deliver(relayed);
  };

  const write = (socket: Socket, line: string) => {
    try {
      socket.write(line + LINE);
    } catch {
      /* The close handler will deal with it. */
    }
  };

  const beClient = () => {
    const socket = connect(path);
    socket.on('connect', () => {
      upstream = socket;
      role = 'client';
      trouble = undefined;
    });
    hold(socket, (line) => accept(line, null), () => {
      if (upstream === socket) upstream = null;
      role = 'alone';
      // The hub quit, or was never there. Either way the socket may now be stale, so the next
      // attempt starts from scratch rather than assuming a hub still exists.
      later(elect);
    });
    socket.on('error', (error: NodeJS.ErrnoException) => {
      /*
        Could not connect, and `bind` said the address was in use. That combination means the
        file is left over from an instance that did not shut down cleanly, so it has to go before
        anybody can bind. This is the self-healing path, and the reason the order is connect-then-
        unlink rather than the other way round: unlinking first would evict a live hub.
      */
      if (error.code === 'ECONNREFUSED' || error.code === 'ENOENT') {
        void unlink(path).catch(() => {}).then(() => { later(elect); });
        return;
      }
      trouble = error.message;
      later(elect);
    });
  };

  const elect = () => {
    if (stopped) return;
    const next = createServer((socket) => {
      clients.add(socket);
      hold(socket, (line) => accept(line, socket), () => { clients.delete(socket); });
    });
    next.on('error', (error: NodeJS.ErrnoException) => {
      next.close();
      if (error.code === 'EADDRINUSE') { beClient(); return; }
      trouble = error.message;
      later(elect);
    });
    next.listen(path, () => {
      server = next;
      role = 'hub';
      trouble = undefined;
    });
  };

  elect();

  return {
    send(relayed) {
      const line = JSON.stringify({ ...relayed, origin: instance });
      if (role === 'hub') {
        for (const client of clients) write(client, line);
        return;
      }
      if (upstream) write(upstream, line);
      // Alone: nothing to send to, and nothing to report. A channel with no listener is the
      // ordinary case, not a failure.
    },
    status() {
      return { role, instance, peers: role === 'hub' ? clients.size : 0, trouble };
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      for (const client of clients) client.destroy();
      clients.clear();
      upstream?.destroy();
      upstream = null;
      await new Promise<void>((resolve) => {
        if (!server) { resolve(); return; }
        server.close(() => resolve());
      });
      // Only the hub owns the file, so only the hub removes it. A client unlinking here would
      // delete a live hub's socket on its way out.
      if (server) await unlink(path).catch(() => {});
      server = null;
      role = 'alone';
    },
  };
}

/** Wires the relay to IPC, and to every window that is open or opens later. */
export function registerLambdaRelayIpc(options: {
  ipcMain: IpcMain;
  authorize(event: IpcMainInvokeEvent): void;
  windows(): BrowserWindow[];
}): Relay {
  const relay = startRelay({
    deliver: (relayed) => {
      for (const window of options.windows()) {
        if (!window.isDestroyed()) window.webContents.send('lambda-relay:carried', relayed);
      }
    },
  });

  options.ipcMain.handle('lambda-relay:send', (event, relayed: Relayed) => {
    options.authorize(event);
    relay.send(relayed);
  });
  options.ipcMain.handle('lambda-relay:status', (event) => {
    options.authorize(event);
    return relay.status();
  });

  return relay;
}

import { app } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** beholdd v2's default listener. The legacy exec-bog service keeps 6767. */
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 6768;

const MAX_LOG_LINES = 200;
const STOP_GRACE_MS = 5000;

export interface BeholddInfo {
  binaryPath: string;
  installed: boolean;
  manifest: Record<string, unknown> | null;
  defaultConfigPath: string;
  exampleConfigPath: string;
  defaultHost: string;
  defaultPort: number;
}

export interface BeholddStatus {
  running: boolean;
  pid: number | null;
  startedAt: number | null;
  host: string | null;
  port: number | null;
  configPath: string | null;
  lastExit: { code: number | null; signal: string | null; at: number } | null;
  logs: string[];
}

// Vendored by `npm run deps:sync`; packaged builds carry the same tree in resources.
const vendorRoot = () =>
  app.isPackaged ? join(process.resourcesPath, 'vendor', 'beholdd') : join(app.getAppPath(), 'vendor', 'beholdd');

let child: ChildProcess | null = null;
let startedAt: number | null = null;
let runningWith: { host: string; port: number; configPath: string } | null = null;
let lastExit: BeholddStatus['lastExit'] = null;
let logs: string[] = [];

const appendLog = (line: string) => {
  logs = [...logs, line].slice(-MAX_LOG_LINES);
};

/**
 * The config used when a caller does not name one — which is the case for the Connect
 * button on a source row. beholdd v2 rejects a v1 config outright (`unknown field
 * runtime_root`), so a v2-named file sitting beside the legacy one wins.
 */
function resolveDefaultConfig(): string {
  const home = process.env.BEHOLDD_HOME || join(homedir(), '.beholdd');
  const legacy = join(home, 'config.yaml');
  const candidates = [join(home, 'config.v2.yaml'), legacy];
  return candidates.find((candidate) => existsSync(candidate)) ?? legacy;
}

export const info = (): BeholddInfo => {
  const root = vendorRoot();
  const binaryPath = join(root, 'bin', 'beholdd');
  const manifestPath = join(root, 'manifest.json');

  let manifest: Record<string, unknown> | null = null;
  try {
    if (existsSync(manifestPath)) manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    console.error('[beholdd] unreadable manifest:', error);
  }

  return {
    binaryPath,
    installed: existsSync(binaryPath),
    manifest,
    defaultConfigPath: resolveDefaultConfig(),
    exampleConfigPath: join(root, 'share', 'config.example.yaml'),
    defaultHost: DEFAULT_HOST,
    defaultPort: DEFAULT_PORT,
  };
};

export const status = (): BeholddStatus => ({
  running: !!child && child.exitCode === null,
  pid: child?.pid ?? null,
  startedAt,
  host: runningWith?.host ?? null,
  port: runningWith?.port ?? null,
  configPath: runningWith?.configPath ?? null,
  lastExit,
  logs,
});

export async function start(options: { configPath?: string; host?: string; port?: number }): Promise<BeholddStatus> {
  if (child && child.exitCode === null) return status();

  const { binaryPath, installed, defaultConfigPath } = info();
  if (!installed) {
    throw new Error(`beholdd is not vendored yet — run "npm run deps:sync" (expected ${binaryPath})`);
  }

  const configPath = options.configPath || defaultConfigPath;
  if (!existsSync(configPath)) throw new Error(`config not found: ${configPath}`);
  const host = options.host || DEFAULT_HOST;
  const port = options.port || DEFAULT_PORT;

  logs = [];
  lastExit = null;
  startedAt = Date.now();
  runningWith = { host, port, configPath };
  appendLog(`$ beholdd serve --config ${configPath} --host ${host} --port ${port}`);

  const next = spawn(binaryPath, ['serve', '--config', configPath, '--host', host, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child = next;

  for (const stream of [next.stdout, next.stderr]) {
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (line.trim()) appendLog(line.trimEnd());
      }
    });
  }

  next.on('error', (error) => appendLog(`spawn failed: ${error.message}`));
  next.on('exit', (code, signal) => {
    lastExit = { code, signal, at: Date.now() };
    appendLog(`beholdd exited (code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''})`);
    if (child === next) {
      child = null;
      startedAt = null;
      runningWith = null;
    }
  });

  // A config the server rejects kills the child in milliseconds. Settle briefly so callers
  // never see an optimistic "running" for a process that has already exited.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 400);
    next.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  return status();
}

export async function stop(): Promise<BeholddStatus> {
  const current = child;
  if (!current || current.exitCode !== null) return status();

  current.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      current.kill('SIGKILL');
      resolve();
    }, STOP_GRACE_MS);
    current.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });

  return status();
}

/**
 * Stop then start, so a wedged server is one button rather than two. Sequencing lives here
 * because the renderer cannot guarantee the stop finished before the start begins.
 */
export async function restart(options: { configPath?: string; host?: string; port?: number }): Promise<BeholddStatus> {
  await stop();
  return start(options);
}

/** Best-effort stop for app shutdown; the child must not outlive Antimatter. */
export const stopOnQuit = () => {
  child?.kill('SIGTERM');
};

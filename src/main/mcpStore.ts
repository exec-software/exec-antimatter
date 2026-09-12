import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  enabled: boolean;
  /** Tools switched off by hand; everything else on the server is offered to the model. */
  disabledTools?: string[];
  /** Ships with Antimatter, so its command and args are managed rather than user-edited. */
  builtin?: boolean;
  createdAt: number;
}

interface StoreFile {
  version: 1;
  servers: McpServerConfig[];
  /** Set once the built-in server has been introduced, so we only migrate a store once. */
  adoptedBuiltin?: boolean;
}

const EMPTY: StoreFile = { version: 1, servers: [] };
let cache: StoreFile | null = null;

const storePath = () => join(app.getPath('userData'), 'mcp-servers.json');

/** Antimatter's own MCP server, built from mcp/ in this repository. */
export const BUILTIN_ID = 'antimatter';

/**
 * Spawn stdio servers through Electron's own binary in Node mode: no system Node needed,
 * and it keeps working inside a packaged build.
 */
export const nodeCommand = () => process.execPath;
export const nodeEnv = (extra?: Record<string, string>) => ({ ELECTRON_RUN_AS_NODE: '1', ...extra });

/** The variables our own server and the Beholder coding server read for the working tree. */
export const WORKSPACE_ENV = 'CODING_WORKSPACE_PATH';
export const ANTIMATTER_WORKSPACE_ENV = 'ANTIMATTER_WORKSPACE';

/**
 * Where the bundled server lives. In development that is dist-electron next to the sources;
 * in a packaged build it is unpacked beside the asar (see asarUnpack in package.json), because
 * a child process cannot be spawned from inside an archive.
 */
function builtinEntrypoint(): string {
  const base = app.isPackaged ? app.getAppPath().replace('app.asar', 'app.asar.unpacked') : app.getAppPath();
  return join(base, 'dist-electron', 'mcp', 'server.js');
}

export function builtinServer(workspace = homedir()): McpServerConfig {
  return {
    id: BUILTIN_ID,
    name: 'Antimatter tools',
    command: nodeCommand(),
    args: [builtinEntrypoint()],
    env: nodeEnv({ [ANTIMATTER_WORKSPACE_ENV]: workspace, [WORKSPACE_ENV]: workspace }),
    enabled: true,
    disabledTools: [],
    builtin: true,
    createdAt: Date.now(),
  };
}

/** First run: adopt the Beholder MCP servers already installed under ~/.beholder/mcp. */
export function discoverBeholderServers(): McpServerConfig[] {
  const beholderHome = join(homedir(), '.beholder');
  const root = join(beholderHome, 'mcp');
  if (!existsSync(root)) return [];

  const sharedEnv = {
    [WORKSPACE_ENV]: homedir(),
    [ANTIMATTER_WORKSPACE_ENV]: homedir(),
    NOTEBOOK_PATH: join(beholderHome, 'notebook'),
    MEMORY_PATH: join(beholderHome, 'memory'),
    BEHOLDER_IMAGE_OUTPUT_PATH: join(beholderHome, 'images'),
    BEHOLDER_AUDIO_OUTPUT_PATH: join(beholderHome, 'audio'),
  };

  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, entrypoint: join(root, entry.name, 'dist', 'index.js') }))
    .filter(({ entrypoint }) => existsSync(entrypoint))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, entrypoint }) => ({
      id: name,
      name,
      command: nodeCommand(),
      args: [entrypoint],
      env: nodeEnv(sharedEnv),
      // Beholder servers are experimental; the built-in server is the supported path.
      enabled: false,
      disabledTools: [],
      createdAt: Date.now(),
    }));
}

const read = (): StoreFile => {
  if (cache) return cache;
  const file = storePath();
  if (!existsSync(file)) {
    cache = { ...EMPTY, servers: [] };
    return cache;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as StoreFile;
    cache = parsed?.version === 1 && Array.isArray(parsed.servers) ? parsed : { ...EMPTY, servers: [] };
  } catch (error) {
    console.error('[mcp] unreadable server store, starting empty:', error);
    cache = { ...EMPTY, servers: [] };
  }
  return cache;
};

const write = (next: StoreFile) => {
  cache = next;
  const file = storePath();
  mkdirSync(dirname(file), { recursive: true });
  // Write then rename so an interrupted save never truncates the existing store.
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
};

export const list = (): McpServerConfig[] => read().servers;

export const save = (server: McpServerConfig): McpServerConfig => {
  const current = read();
  write({ ...current, servers: [...current.servers.filter((entry) => entry.id !== server.id), server] });
  return server;
};

export const remove = (id: string) => {
  const current = read();
  write({ ...current, servers: current.servers.filter((entry) => entry.id !== id) });
};

export const update = (id: string, patch: Partial<McpServerConfig>): McpServerConfig | null => {
  const existing = read().servers.find((entry) => entry.id === id);
  if (!existing) return null;
  return save({ ...existing, ...patch, id: existing.id });
};

export const workspace = (): string =>
  read().servers.find((server) => server.id === BUILTIN_ID)?.env?.[ANTIMATTER_WORKSPACE_ENV] ?? homedir();

/**
 * Points every server's file tools at `directory`. The value is read when a server is
 * spawned, so callers must reconnect for this to take effect.
 */
export function setWorkspace(directory: string | null): string {
  const next = directory || homedir();
  const current = read();
  write({
    ...current,
    servers: current.servers.map((server) => ({
      ...server,
      env: { ...(server.env ?? {}), [WORKSPACE_ENV]: next, [ANTIMATTER_WORKSPACE_ENV]: next },
    })),
  });
  return next;
}

/**
 * Makes sure the store reflects what ships with this build: the built-in server is always
 * present with a current command and entrypoint, and anything installed on the machine is
 * adopted the first time we run. A user's enabled flag and per-tool choices are preserved.
 */
export function ensureSeeded(): McpServerConfig[] {
  const current = read();
  const firstRun = !existsSync(storePath());
  const servers = firstRun ? discoverBeholderServers() : [...current.servers];

  const existing = servers.find((server) => server.id === BUILTIN_ID);
  const fresh = builtinServer(workspace());
  const builtin: McpServerConfig = existing
    ? { ...existing, ...fresh, enabled: existing.enabled, disabledTools: existing.disabledTools ?? [], createdAt: existing.createdAt }
    : fresh;

  // One-time: when the built-in server arrives, the experimental Beholder servers step aside
  // rather than doubling every tool. They stay listed, and can be switched back on in Tools.
  const adopting = !current.adoptedBuiltin;
  const others = servers
    .filter((server) => server.id !== BUILTIN_ID)
    .map((server) => (adopting ? { ...server, enabled: false } : server));

  write({ version: 1, servers: [builtin, ...others], adoptedBuiltin: true });
  return list();
}

export const storeLocation = () => storePath();

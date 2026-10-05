import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

export type NyTool = 'compiler' | 'interpreter' | 'lsp' | 'debugger';
export interface NyToolchainOptions {
  sdkPath?: string;
  environment?: NodeJS.ProcessEnv;
  homeDirectory?: string;
  /** Antimatter's application directory, for a sibling Ny checkout. */
  appDirectory?: string;
}
export interface NyToolchain {
  sdkPath: string | null;
  compiler: string | null;
  interpreter: string | null;
  lsp: string | null;
  debugger: string | null;
  source: string | null;
  error: string | null;
}
const names: Record<NyTool, string> = { compiler: 'nycompiler', interpreter: 'nyinterpreter', lsp: 'nylsp', debugger: 'nydebugger' };
const toolNames = Object.keys(names) as NyTool[];

function executable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch { return false; }
}

function expandPath(value: string, root: string, home: string): string {
  const expanded = value.trim().replace(/\$\{workspaceFolder\}/g, root);
  return resolve(expanded === '~' ? home : /^[~][/\\]/.test(expanded) ? join(home, expanded.slice(2)) : isAbsolute(expanded) ? expanded : join(root, expanded));
}

function layouts(root: string): string[] {
  // v1 ships a flat SDK. Older development/install layouts remain discoverable.
  return [root, join(root, 'build', 'sdk'), join(root, 'sdk'), join(root, 'bin'), join(root, 'build', 'cmake', 'bin'), join(root, 'build', 'sdk', 'bin')];
}

function ancestors(path: string): string[] {
  const result: string[] = [];
  for (let current = resolve(path), depth = 0; depth < 8; depth++) {
    result.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return result;
}

/** Resolve a single coherent SDK, never splice compiler/runtime versions from different installs. */
export function resolveNyToolchain(root: string, options: NyToolchainOptions = {}): NyToolchain {
  const environment = options.environment ?? process.env;
  const home = options.homeDirectory ?? homedir();
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const configured = options.sdkPath?.trim() || environment.NY_SDK_PATH?.trim() || environment.NY_SDK_DIR?.trim() || environment.NY_HOME?.trim();
  const candidates: { directory: string; source: string }[] = [];
  if (configured) {
    candidates.push(...layouts(expandPath(configured, root, home)).map((directory) => ({ directory, source: 'configured' })));
  } else {
    candidates.push(...layouts(resolve(root)).map((directory) => ({ directory, source: 'workspace' })));
    const pathValue = environment.PATH ?? environment.Path ?? '';
    candidates.push(...pathValue.split(delimiter).filter(Boolean).map((directory) => ({ directory: resolve(directory), source: 'path' })));
    const bases = new Set([...ancestors(root), ...ancestors(options.appDirectory ?? process.cwd())]);
    for (const base of bases) {
      for (const checkout of [join(base, 'exec-lang-ny'), join(base, 'Projects', 'exec-lang-ny')]) {
        candidates.push(...layouts(checkout).map((directory) => ({ directory, source: 'sibling' })));
      }
    }
  }
  const visited = new Set<string>();
  let partial: NyToolchain | null = null;
  for (const { directory, source } of candidates) {
    if (visited.has(directory)) continue;
    visited.add(directory);
    const tools = Object.fromEntries(toolNames.map((tool) => {
      const path = join(directory, names[tool] + suffix);
      return [tool, executable(path) ? path : null];
    })) as Pick<NyToolchain, NyTool>;
    if (!toolNames.some((tool) => tools[tool])) continue;
    const missing = toolNames.filter((tool) => !tools[tool]).map((tool) => names[tool]);
    const found = { ...tools, sdkPath: directory, source, error: missing.length ? `Ny SDK is missing ${missing.join(', ')}. Choose the complete Ny v1 SDK folder.` : null };
    if (!missing.length) return found;
    partial ??= found;
  }
  return partial ?? {
    sdkPath: null, compiler: null, interpreter: null, lsp: null, debugger: null, source: null,
    error: configured ? `No Ny tools were found at the configured SDK path: ${configured}. Choose the SDK folder containing nycompiler.` : 'Ny SDK was not found. Choose a Ny SDK folder or set NY_SDK_PATH (NY_HOME is also supported).',
  };
}

export function requireNyTool(root: string, tool: NyTool, options: NyToolchainOptions = {}): string {
  const tools = resolveNyToolchain(root, options);
  if (!tools[tool]) throw new Error(tools.error ?? `${names[tool]} is unavailable. Choose the complete Ny SDK folder.`);
  return tools[tool];
}

/** Argument vectors: source paths, including spaces and shell metacharacters, remain literal. */
export function nyCompileArgs(source: string, output: string, options: { debugInfo?: boolean; sdkPath?: string; noStdlib?: boolean } = {}): string[] {
  return ['--no-bundle', '--quiet', ...(options.debugInfo ? ['--debug-info'] : []),
    ...(options.noStdlib ? ['--no-stdlib'] : []), ...(options.sdkPath ? ['--sdk-path', options.sdkPath] : []), '--output', output, source];
}

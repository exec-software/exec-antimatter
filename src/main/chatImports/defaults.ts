import { lstat, opendir, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import type { ChatImportSource } from '../../api/chatImports';

type Name = string | RegExp | null;

export interface DefaultChatLocation {
  path: string;
  /** Fixed conversation layouts. Settings and unrelated files remain outside the scan. */
  patterns: readonly (readonly Name[])[];
  database?: true;
}

export interface DefaultChatFile {
  path: string;
  externalId?: string;
}

export const IMPORT_FILE_BYTES = 32 * 1024 * 1024;
export const IMPORT_BATCH_BYTES = 64 * 1024 * 1024;
export const IMPORT_BATCH_FILES = 200;
const MAX_VISITED = 30_000;
const conversationId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Native relative-path comparison handles equivalent lexicographic paths and Windows casing.
const samePath = (canonical: string | null, expected: string): boolean => canonical !== null && relative(canonical, expected) === '';

/** Building the list for the consent dialog performs no filesystem access. */
export function defaultChatLocations(source: ChatImportSource, home: string, env: NodeJS.ProcessEnv): DefaultChatLocation[] {
  const setting = (value: string | undefined, fallback: string) => value && isAbsolute(value) ? value : fallback;
  switch (source) {
    case 'claude':
      return [{ path: join(setting(env.CLAUDE_CONFIG_DIR, join(home, '.claude')), 'projects'), patterns: [[null, /\.jsonl$/i]] }];
    case 'codex': {
      const root = setting(env.CODEX_HOME, join(home, '.codex'));
      return [{ path: join(root, 'sessions'), patterns: [[/^\d{4}$/, /^\d{2}$/, /^\d{2}$/, /^rollout-.*\.jsonl$/i]] },
        { path: join(root, 'archived_sessions'), patterns: [[/^rollout-.*\.jsonl$/i]] }];
    }
    case 'opencode':
      return [{ path: join(setting(env.XDG_DATA_HOME, join(home, '.local', 'share')), 'opencode', 'opencode.db'), patterns: [], database: true }];
    case 'cursor':
      return [{ path: join(home, '.cursor', 'projects'), patterns: [
        [null, 'agent-transcripts', null, /\.jsonl$/i],
        [null, 'agent-transcripts', /\.jsonl$/i],
      ] }];
    case 'antigravity':
      return ['antigravity', 'antigravity-cli', 'antigravity-ide'].map((edition) => ({
        path: join(home, '.gemini', edition, 'brain'),
        patterns: [[conversationId, '.system_generated', 'logs', 'transcript.jsonl']],
      }));
    case 'gemini':
      return [{ path: join(setting(env.GEMINI_CLI_HOME, home), '.gemini', 'tmp'), patterns: [[null, 'chats', /^session-.*\.jsonl?$/i]] }];
  }
}

export async function findDefaultChatFiles(source: ChatImportSource, locations: readonly DefaultChatLocation[], checkCancelled: () => void) {
  const found = new Map<string, DefaultChatFile & { size: number; at: number }>();
  const databases: string[] = [];
  let visited = 0;
  const matches = (name: string, pattern: Name) => pattern === null ? !name.startsWith('.')
    : typeof pattern === 'string' ? name === pattern : pattern.test(name);
  const scan = async (root: string, pattern: readonly Name[], parents: string[] = []): Promise<void> => {
    checkCancelled();
    const directory = join(root, ...parents);
    const handle = await opendir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw new Error('Could not read a default session location. Check access or choose a folder manually.');
    });
    if (!handle) return;
    for await (const entry of handle) {
      checkCancelled();
      if (++visited > MAX_VISITED) throw new Error('Too many entries in the default locations. Choose a smaller session folder.');
      if (!matches(entry.name, pattern[parents.length]) || entry.isSymbolicLink()) continue;
      const next = [...parents, entry.name];
      const path = join(root, ...next);
      if (next.length < pattern.length) {
        if (entry.isDirectory() && samePath(await realpath(path).catch(() => null), path)) await scan(root, pattern, next);
      } else if (entry.isFile() && !found.has(path)) {
        const stat = await lstat(path).catch(() => null);
        if (!stat?.isFile() || !samePath(await realpath(path).catch(() => null), path)) continue;
        const identifier = source === 'antigravity' ? next[0] : source === 'cursor' ? basename(path, extname(path)) : undefined;
        const externalId = identifier && conversationId.test(identifier) ? identifier.toLowerCase() : identifier;
        found.set(path, { path, externalId, at: stat.mtimeMs, size: stat.size });
      }
    }
  };
  for (const location of locations) {
    checkCancelled();
    const stat = await lstat(location.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw new Error('Could not inspect a default session location. Check access or choose files manually.');
    });
    if (!stat || stat.isSymbolicLink()) continue;
    const root = await realpath(location.path).catch(() => null);
    // Do not follow links in ancestors of the locations shown in the consent dialog.
    if (!root || !samePath(root, location.path)) continue;
    if (location.database && stat.isFile()) databases.push(root);
    if (!location.database && stat.isDirectory()) {
      for (const pattern of location.patterns) await scan(root, pattern);
    }
  }
  const files: DefaultChatFile[] = [];
  let bytes = 0;
  const ordered = [...found.values()].sort((a, b) => b.at - a.at || a.path.localeCompare(b.path));
  for (const file of ordered) {
    if (files.length >= IMPORT_BATCH_FILES) break;
    if (file.size > IMPORT_FILE_BYTES || bytes + file.size > IMPORT_BATCH_BYTES) continue;
    bytes += file.size;
    files.push({ path: file.path, externalId: file.externalId });
  }
  const omitted = found.size - files.length;
  return { files, databases, warnings: omitted ? [`${omitted} files exceeded the automatic import limits. Choose a smaller batch to import more.`] : [] };
}

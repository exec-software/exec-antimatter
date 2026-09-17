import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { bool, clip, num, str, type ToolDef } from '../types';
import { display, insideWorkspace, looksBinary, walkFiles } from '../workspace';

const MAX_READ_BYTES = 2 * 1024 * 1024;

/**
 * Atomically writes beside the destination using an unpredictable, exclusively-created file.
 * A fixed `target.tmp` name lets a workspace symlink that name outside the workspace and turns
 * an otherwise confined write into an overwrite elsewhere before rename() ever runs.
 */
function atomicWriteText(target: string, content: string): void {
  const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.antimatter.tmp`);
  let descriptor: number | null = null;
  try {
    descriptor = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
      0o666
    );
    writeFileSync(descriptor, content, 'utf8');
    closeSync(descriptor);
    descriptor = null;
    renameSync(temporary, target);
  } finally {
    if (descriptor !== null) closeSync(descriptor);
    try {
      unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

/**
 * Turns a glob-ish pattern into a regex over the workspace-relative path:
 * `*` stays within one segment, `**` crosses directories, `?` is a single character.
 * The globstar is swapped for a plain-ASCII token first so escaping cannot mangle it.
 */
const patternToRegex = (pattern: string): RegExp => {
  const GLOBSTAR = '__ANTIMATTER_GLOBSTAR__';
  const tokenized = pattern.replace(/\*\*\//g, GLOBSTAR);
  const escaped = tokenized.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const expanded = escaped
    .split(GLOBSTAR)
    .join('(?:.*/)?')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${expanded}$`, 'i');
};

const entryExists = (target: string): boolean => {
  try {
    statSync(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
};

const readText = (target: string): string => {
  const size = statSync(target).size;
  if (size > MAX_READ_BYTES) throw new Error(`File is ${size} bytes; too large to read (limit ${MAX_READ_BYTES}).`);
  const content = readFileSync(target, 'utf8');
  if (looksBinary(content)) throw new Error('File appears to be binary, not text.');
  return content;
};

export const fileTools: ToolDef[] = [
  {
    name: 'workspace_info',
    description: 'Describe the current workspace: its path and the entries at its top level.',
    inputSchema: { type: 'object', properties: {} },
    async run(_args, { workspace }) {
      const entries = readdirSync(workspace, { withFileTypes: true })
        .filter((entry) => !entry.name.startsWith('.'))
        .slice(0, 100)
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .sort();
      return `workspace: ${workspace}\n\ntop level:\n${entries.join('\n') || '(empty)'}`;
    },
  },

  {
    name: 'read_file',
    description: 'Read a UTF-8 text file from the workspace. Optionally read a line range.',
    inputSchema: {
      type: 'object',
      properties: {
        path: str('Path relative to the workspace root.'),
        start_line: num('First line to return, 1-based. Omit to start at the beginning.'),
        end_line: num('Last line to return, inclusive. Omit to read to the end.'),
      },
      required: ['path'],
    },
    async run(args, { workspace }) {
      const target = insideWorkspace(workspace, args.path);
      const content = readText(target);
      if (!args.start_line && !args.end_line) return clip(content);

      const lines = content.split('\n');
      const start = Math.max(1, Number(args.start_line) || 1);
      const end = Math.min(lines.length, Number(args.end_line) || lines.length);
      const slice = lines.slice(start - 1, end).map((line, index) => `${start + index}\t${line}`);
      return clip(slice.join('\n'));
    },
  },

  {
    name: 'write_file',
    description:
      'Create or overwrite a text file in the workspace. Parent directories are created. A reply has an output limit, so write a large file in parts: the first call creates it, and each later call adds the next part with append. Give path and append before content: if a reply is cut off partway through the content, what arrived can then still be saved.',
    inputSchema: {
      type: 'object',
      // append comes before content: models write keys in this order, and a call cut off inside
      // its content has then already said whether it was adding to the file or replacing it.
      properties: {
        path: str('Path relative to the workspace root.'),
        append: bool('Add content to the end of the file instead of replacing it. The file is created if it does not exist.'),
        content: str('Full file contents to write, or the next part when appending.'),
      },
      required: ['path', 'content'],
    },
    async run(args, { workspace }) {
      const target = insideWorkspace(workspace, args.path);
      const content = String(args.content ?? '');
      mkdirSync(dirname(target), { recursive: true });
      // Appending rewrites the whole file too, so a write cut short never leaves half a part.
      const before = args.append === true && entryExists(target) ? readText(target) : null;
      // Write then rename so an interrupted write never truncates an existing file.
      atomicWriteText(target, before === null ? content : `${before}${content}`);
      return before === null
        ? `Wrote ${content.length} characters to ${display(workspace, target)}.`
        : `Appended ${content.length} characters to ${display(workspace, target)}, which now holds ${before.length + content.length}.`;
    },
  },

  {
    name: 'edit_file',
    description:
      'Replace an exact string in a file. The old string must appear exactly once unless replace_all is true.',
    inputSchema: {
      type: 'object',
      properties: {
        path: str('Path relative to the workspace root.'),
        old_string: str('Exact text to replace, including indentation.'),
        new_string: str('Replacement text.'),
        replace_all: bool('Replace every occurrence instead of requiring exactly one.'),
      },
      required: ['path', 'old_string', 'new_string'],
    },
    async run(args, { workspace }) {
      const target = insideWorkspace(workspace, args.path);
      const content = readText(target);
      const oldString = String(args.old_string);
      const newString = String(args.new_string);

      const occurrences = content.split(oldString).length - 1;
      if (occurrences === 0) throw new Error('The old_string was not found in the file.');
      if (occurrences > 1 && !args.replace_all) {
        throw new Error(`The old_string appears ${occurrences} times. Add more context, or set replace_all.`);
      }

      const updated = args.replace_all ? content.split(oldString).join(newString) : content.replace(oldString, newString);
      atomicWriteText(target, updated);
      return `Replaced ${args.replace_all ? occurrences : 1} occurrence(s) in ${display(workspace, target)}.`;
    },
  },

  {
    name: 'list_directory',
    description: 'List the entries of one directory in the workspace.',
    inputSchema: {
      type: 'object',
      properties: { path: str('Directory relative to the workspace root. Defaults to the root.') },
    },
    async run(args, { workspace }) {
      const target = insideWorkspace(workspace, args.path ?? '.');
      const entries = readdirSync(target, { withFileTypes: true }).map((entry) => {
        if (entry.isDirectory()) return `${entry.name}/`;
        try {
          return `${entry.name}\t${statSync(join(target, entry.name)).size} bytes`;
        } catch {
          return entry.name;
        }
      });
      return clip(`${display(workspace, target)}:\n${entries.sort().join('\n') || '(empty)'}`);
    },
  },

  {
    name: 'find_files',
    description: 'Find files by name pattern, for example "*.ts" or "src/**/*.tsx".',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: str('Glob-style pattern matched against workspace-relative paths.'),
        limit: num('Maximum number of paths to return. Default 200.'),
      },
      required: ['pattern'],
    },
    async run(args, { workspace }) {
      const regex = patternToRegex(String(args.pattern));
      const limit = Math.min(Number(args.limit) || 200, 1000);
      const found: string[] = [];

      for (const file of walkFiles(workspace)) {
        const relativePath = display(workspace, file);
        const baseName = relativePath.split('/').pop() ?? '';
        if (regex.test(relativePath) || regex.test(baseName)) {
          found.push(relativePath);
          if (found.length >= limit) break;
        }
      }
      return found.length ? clip(found.join('\n')) : `No files matched ${args.pattern}.`;
    },
  },

  {
    name: 'search_text',
    description: 'Search file contents for a regular expression and return matching lines with their paths.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('Regular expression to search for.'),
        path: str('Limit the search to this subdirectory.'),
        ignore_case: bool('Match case-insensitively. Default true.'),
        limit: num('Maximum number of matching lines. Default 100.'),
      },
      required: ['query'],
    },
    async run(args, { workspace }) {
      const root = insideWorkspace(workspace, args.path ?? '.');
      const flags = args.ignore_case === false ? '' : 'i';
      const regex = new RegExp(String(args.query), flags);
      const limit = Math.min(Number(args.limit) || 100, 500);
      const hits: string[] = [];

      for (const file of walkFiles(root, { maxFileBytes: 1024 * 1024 })) {
        let content: string;
        try {
          content = readFileSync(file, 'utf8');
        } catch {
          continue;
        }
        if (looksBinary(content)) continue;

        const lines = content.split('\n');
        for (let index = 0; index < lines.length; index += 1) {
          if (!regex.test(lines[index])) continue;
          hits.push(`${display(workspace, file)}:${index + 1}: ${lines[index].trim().slice(0, 240)}`);
          if (hits.length >= limit) return clip(hits.join('\n'));
        }
      }
      return hits.length ? clip(hits.join('\n')) : `No matches for ${args.query}.`;
    },
  },

  {
    name: 'file_info',
    description: 'Report size, modification time, and line count for one file.',
    inputSchema: {
      type: 'object',
      properties: { path: str('Path relative to the workspace root.') },
      required: ['path'],
    },
    async run(args, { workspace }) {
      const target = insideWorkspace(workspace, args.path);
      const stats = statSync(target);
      const details = [
        `path: ${display(workspace, target)}`,
        `type: ${stats.isDirectory() ? 'directory' : 'file'}`,
        `size: ${stats.size} bytes`,
        `modified: ${stats.mtime.toISOString()}`,
      ];
      if (stats.isFile() && stats.size <= MAX_READ_BYTES) {
        try {
          const content = readFileSync(target, 'utf8');
          details.push(looksBinary(content) ? 'content: binary' : `lines: ${content.split('\n').length}`);
        } catch {
          // Unreadable as text; the stat details above are still useful.
        }
      }
      return details.join('\n');
    },
  },
];

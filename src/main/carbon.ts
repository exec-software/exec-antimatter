import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Carbons — a copy of what actually happened, kept on disk.
 *
 * The name is the old one: a carbon copy, made as you write rather than reconstructed
 * afterwards. Antimatter's version records the turn as the main process saw it, which is
 * deliberately not the same as what the transcript shows. The UI can only report what the model
 * said it did; a carbon records what was sent, which directory it was sent about, and what each
 * tool was actually called with.
 *
 * That distinction has already earned its place. A turn reported writing files and none appeared
 * where they were expected — because the tool servers were pointed at a directory nobody had
 * nominated, which the chat window never showed. A carbon would have had the answer in its
 * header.
 */

export interface CarbonMeta {
  threadId: string;
  runId: string;
  model: string;
  sourceName: string;
  /** The directory the tool servers were pointed at. The single most useful line in the file. */
  workspace: string;
  accessMode: string;
  contextTokens?: number;
  compacted?: number;
}

export interface CarbonEntry {
  kind: 'system' | 'user' | 'assistant' | 'tool' | 'note';
  /** Tool name, or the role label to print. */
  label?: string;
  body: string;
}

interface Carbon {
  path: string;
  startedAt: string;
  meta: CarbonMeta;
  entries: CarbonEntry[];
}

let root = join(homedir(), '.antimatter', 'carbons');
const open = new Map<string, Carbon>();

export const useRoot = (path: string): void => {
  root = path;
};

export const location = (): string => root;

const stamp = (date: Date) => date.toISOString().replace(/[:.]/g, '-');

/** Long tool results are the bulk of a carbon; keep enough to be evidence, not the whole file. */
const clip = (text: string, max = 8_000): string =>
  text.length <= max ? text : `${text.slice(0, max)}\n… [${text.length - max} more characters]`;

const fence = (body: string): string => {
  // A body containing ``` needs a longer fence, or the file stops making sense at that point.
  const longest = Math.max(2, ...[...body.matchAll(/`{3,}/g)].map((match) => match[0].length));
  const rail = '`'.repeat(longest + 1);
  return `${rail}\n${body}\n${rail}`;
};

function render(carbon: Carbon): string {
  const { meta } = carbon;
  const lines = [
    `# Carbon — ${meta.threadId}`,
    '',
    `- **started:** ${carbon.startedAt}`,
    `- **updated:** ${new Date().toISOString()}`,
    `- **model:** ${meta.model} (${meta.sourceName})`,
    `- **working dir:** ${meta.workspace}`,
    `- **permissions:** ${meta.accessMode}`,
    `- **messages:** ${carbon.entries.length}`,
  ];
  if (meta.contextTokens) lines.push(`- **context window:** ${meta.contextTokens.toLocaleString()} tokens`);
  if (meta.compacted) lines.push(`- **compacted:** ${meta.compacted} earlier messages folded away`);
  lines.push('', '---', '');

  carbon.entries.forEach((entry, index) => {
    lines.push(`## [${index}] ${entry.label ?? entry.kind}`, '');
    // Prose reads better unfenced; anything machine-shaped keeps its fence.
    lines.push(entry.kind === 'user' || entry.kind === 'assistant' ? entry.body : fence(entry.body), '');
  });

  return `${lines.join('\n')}\n`;
}

function flush(carbon: Carbon): void {
  try {
    mkdirSync(root, { recursive: true });
    const temporary = `${carbon.path}.tmp`;
    writeFileSync(temporary, render(carbon));
    renameSync(temporary, carbon.path);
  } catch (error) {
    // A carbon is a record, never a dependency: failing to write one must not fail the turn.
    console.error('[carbon] could not write:', error);
  }
}

export function start(meta: CarbonMeta): string {
  const startedAt = new Date().toISOString();
  const path = join(root, `carbon-${stamp(new Date())}_${Math.floor(Math.random() * 1_000_000)}.md`);
  const carbon: Carbon = { path, startedAt, meta, entries: [] };
  open.set(meta.runId, carbon);
  flush(carbon);
  return path;
}

export function add(runId: string, entry: CarbonEntry): void {
  const carbon = open.get(runId);
  if (!carbon) return;
  carbon.entries.push({ ...entry, body: clip(entry.body) });
  flush(carbon);
}

export function update(runId: string, patch: Partial<CarbonMeta>): void {
  const carbon = open.get(runId);
  if (!carbon) return;
  carbon.meta = { ...carbon.meta, ...patch };
  flush(carbon);
}

/** Closes the run out. The file stays; only the handle is released. */
export function finish(runId: string, note?: string): string | null {
  const carbon = open.get(runId);
  if (!carbon) return null;
  if (note) carbon.entries.push({ kind: 'note', label: 'note', body: note });
  flush(carbon);
  open.delete(runId);
  return carbon.path;
}

export interface CarbonSummary {
  path: string;
  name: string;
  bytes: number;
  modified: number;
  /** First line of the header, so a list is readable without opening anything. */
  title: string;
}

export function list(limit = 50): CarbonSummary[] {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const path = join(root, name);
      const stats = statSync(path);
      let title = name;
      try {
        // The working dir line is what anyone scanning this list is actually looking for.
        const head = readFileSync(path, 'utf8').slice(0, 600);
        title = /- \*\*working dir:\*\* (.+)/.exec(head)?.[1]?.trim() ?? name;
      } catch {
        // Unreadable: the file name still identifies it.
      }
      return { path, name, bytes: stats.size, modified: stats.mtimeMs, title };
    })
    .sort((a, b) => b.modified - a.modified)
    .slice(0, limit);
}

export const read = (path: string): string => {
  // Only ever our own directory: a carbon viewer is not a file browser.
  if (!path.startsWith(root)) throw new Error('That file is not a carbon.');
  return readFileSync(path, 'utf8');
};

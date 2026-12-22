import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { antimatterDir, ensureWorkspaceHistory } from './fileHistory';

/**
 * The code graph's shared vocabulary and its durable record format.
 *
 * The format here is the portability contract, not the storage engine: a body written by this
 * app is byte-identical to the body Antimatter Next will read back out of Enigma, so moving
 * between a local file, an Enigma record store, and a shared index on the cluster is a change of
 * writer, never a migration. Keep every field in this module deterministic and serialization-
 * stable — see `encodeFileRecord`.
 */

/** Record scope. Mirrors Enigma's scope naming so a store opened by either profile agrees. */
export const CODE_GRAPH_SCOPE = 'antimatter.codegraph.v1';

/** What a definition is. Deliberately coarse: finer kinds have no query behind them yet. */
export type SymbolKind =
  | 'function' | 'class' | 'interface' | 'type' | 'enum' | 'const' | 'variable'
  | 'method' | 'property' | 'namespace';

/**
 * How one name reaches another.
 *
 * `call` and `new` are the edges `explore_code` answers questions about; `extends`, `implements`
 * and `type` are cheap to collect at the same time and make a definition's shape legible without
 * reading the file. `ref` is everything else, kept because a bare mention is still evidence that
 * two files are related.
 */
export type ReferenceKind = 'call' | 'new' | 'extends' | 'implements' | 'type' | 'ref';

export interface SymbolRecord {
  name: string;
  kind: SymbolKind;
  /** Enclosing definition's name, for a method or a nested function. */
  container: string | null;
  exported: boolean;
  startLine: number;
  endLine: number;
  startOffset: number;
  endOffset: number;
}

export interface ReferenceRecord {
  name: string;
  kind: ReferenceKind;
  line: number;
  offset: number;
  /** Name of the definition this reference sits inside, when it sits inside one. */
  from: string | null;
  /** True when the name followed a dot, so it is a member access rather than a bare name. */
  member: boolean;
}

export interface ImportRecord {
  /** The name as the exporting module spells it; `*` for a namespace import. */
  imported: string;
  /** The name this file uses, when it differs. */
  local: string;
  /** Module specifier exactly as written. */
  source: string;
  line: number;
}

/**
 * One source file's extraction. This is the unit of storage: one record per file, keyed by
 * `recordKey`, so an incremental re-index is a conditional put of exactly the files that changed.
 */
export interface FileRecord {
  /** Workspace-relative path, forward slashes, no leading `./`. */
  path: string;
  language: string;
  /** SHA-256 of the file's bytes, hex. The re-index trigger of record. */
  hash: string;
  bytes: number;
  lines: number;
  symbols: SymbolRecord[];
  references: ReferenceRecord[];
  imports: ImportRecord[];
  /** Extractor revision. A bump re-indexes everything, because older bodies may lack fields. */
  extractor: number;
}

/** Bump when extraction changes in a way that makes an existing body wrong or incomplete. */
export const EXTRACTOR_REVISION = 3;

/**
 * Enigma Lite holds at most 16 keys and reports `invalid_text` for a body containing NUL, so the
 * settings a person actually sets live there and the per-file bodies do not. These are the keys.
 */
export const SETTINGS_KEYS = {
  enabled: 'enabled',
  repoId: 'repo-id',
  generation: 'generation',
  excludes: 'excludes',
  extractor: 'extractor',
} as const;

/** `cg/<path>`: one key per file, stable across runs and hosts. */
export const recordKey = (path: string): string => `cg/${path}`;

const KEY_ORDER: (keyof FileRecord)[] = [
  'path', 'language', 'hash', 'bytes', 'lines', 'extractor', 'symbols', 'references', 'imports',
];

/**
 * Serializes a record to the exact bytes that go into storage.
 *
 * Deterministic on purpose: the same extraction must produce the same body on every machine, or
 * `expected_version` writes churn and two hosts disagree about whether a file changed. Key order
 * is fixed here rather than left to insertion order, and the body carries no newline so a store
 * that frames by line cannot be confused by its contents.
 */
export function encodeFileRecord(record: FileRecord): string {
  const ordered: Record<string, unknown> = {};
  for (const key of KEY_ORDER) ordered[key] = record[key];
  const body = JSON.stringify(ordered);
  // A NUL would be legal UTF-8 and legal in a full Enigma record, but Lite refuses to read it
  // back. Nothing in an extraction should produce one; if something does, that is a scanner bug
  // and it must not reach the store silently.
  if (body.includes('\u0000')) throw new Error(`Code graph record for ${record.path} contains NUL.`);
  return body;
}

export function decodeFileRecord(body: string): FileRecord {
  const value = JSON.parse(body) as FileRecord;
  if (!value || typeof value !== 'object' || typeof value.path !== 'string'
      || typeof value.hash !== 'string' || !Array.isArray(value.symbols)
      || !Array.isArray(value.references) || !Array.isArray(value.imports)) {
    throw new Error('Unrecognized code graph record.');
  }
  return value;
}

/**
 * Where a workspace's graph lives, and whether it is on.
 *
 * The signal is the directory, the same choice `fileHistory` makes and for the same reason: the
 * check runs in the MCP tool process, which has no view of the application's settings, and a
 * setting read over IPC would need the tool server to reconnect before a toggle took effect.
 * Antimatter creates the directory when the setting is on; deleting it turns the graph off and
 * discards the index, which is what deleting a directory called `codegraph` should do.
 */
export const codeGraphDir = (workspace: string): string => join(antimatterDir(workspace), 'codegraph');

/**
 * Deliberately uncached, unlike `historyEnabled`.
 *
 * History checks this on every file write, so it caches and accepts that a toggle needs the
 * cache cleared. The graph is checked once per `explore_code` call, where a `stat` is free, and
 * caching would be actively wrong: the service creates its own directories on use, so a process
 * holding a stale `true` after the directory was removed would recreate it and quietly turn the
 * feature back on. Reading the filesystem every time is what makes the directory the single
 * source of truth it is supposed to be.
 */
export function codeGraphEnabled(workspace: string): boolean {
  try { return statSync(codeGraphDir(workspace)).isDirectory(); } catch { return false; }
}

/**
 * Turns the graph on for a workspace.
 *
 * Reuses `ensureWorkspaceHistory` for the shared `.antimatter/` scaffolding — its `.gitignore`
 * holding `*` is what keeps an index of the whole repository from reaching a remote — and asks it
 * not to create the file-history store, which is a separate setting a person may well want off.
 */
export function enableCodeGraph(workspace: string): void {
  ensureWorkspaceHistory(workspace, { history: false });
  mkdirSync(codeGraphDir(workspace), { recursive: true });
}

/**
 * Turns it off and discards the store, index and settings with it.
 *
 * Deleting is safe in a way it would not be for file history: every byte here was extracted from
 * the workspace's own source and a later `refresh` reproduces all of it, which is exactly the
 * claim `rebuildFromRecords` exists to keep honest. Scoped to the graph's own directory so the
 * scratch area and any file history beside it are untouched.
 */
export function disableCodeGraph(workspace: string): void {
  rmSync(codeGraphDir(workspace), { recursive: true, force: true });
}

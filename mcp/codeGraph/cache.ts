/**
 * The query index: a derived, disposable cache over the durable records.
 *
 * This is explicitly not the source of truth. Enigma holds the extraction, and everything here
 * can be deleted and rebuilt from those bodies at any time, which is what makes the storage
 * question and the query question independent — a shared index on the cluster later replaces this
 * file and nothing else. Resolution is by name, at query time, so a re-indexed file never
 * invalidates edges recorded elsewhere and there is no global re-resolution pass to get wrong.
 *
 * `node:sqlite` rather than a dependency: Electron 44 bundles Node 24, which ships `DatabaseSync`.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import type { FileRecord, SymbolKind } from '../../src/api/codeGraph';

export interface Definition {
  path: string;
  name: string;
  kind: SymbolKind;
  container: string | null;
  exported: boolean;
  startLine: number;
  endLine: number;
  startOffset: number;
  endOffset: number;
}

export interface Edge {
  path: string;
  line: number;
  /** The definition the reference sits inside, when it sits inside one. */
  from: string | null;
  kind: string;
}

export interface Callee {
  name: string;
  kind: string;
  /** Where the call resolves, when it resolves. */
  definedAt: string | null;
  /** How it resolved, so the reader can judge the edge: a guess is labelled as one. */
  via: 'same-file' | 'import' | 'unique' | 'ambiguous' | 'unresolved';
  /** Candidate definitions, when more than one name matched and none was preferred. */
  candidates: number;
}

export interface Dependent {
  path: string;
  source: string;
  line: number;
  local: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY, hash TEXT NOT NULL, language TEXT NOT NULL, lines INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL, size INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS symbols (
  path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, container TEXT,
  exported INTEGER NOT NULL, start_line INTEGER NOT NULL, end_line INTEGER NOT NULL,
  start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS refs (
  path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, line INTEGER NOT NULL,
  from_symbol TEXT, member INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS imports (
  path TEXT NOT NULL, imported TEXT NOT NULL, local TEXT NOT NULL, source TEXT NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS symbols_name ON symbols(name);
CREATE INDEX IF NOT EXISTS symbols_path ON symbols(path);
CREATE INDEX IF NOT EXISTS refs_name ON refs(name, kind);
CREATE INDEX IF NOT EXISTS refs_path ON refs(path, line);
CREATE INDEX IF NOT EXISTS imports_imported ON imports(imported);
CREATE INDEX IF NOT EXISTS imports_path ON imports(path);
`;

export class GraphCache {
  private readonly db: DatabaseSync;

  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL');
    // A cache has nothing to lose: durability here buys only slower indexing.
    this.db.exec('PRAGMA synchronous = OFF');
    this.db.exec(SCHEMA);
  }

  /** Drops and recreates the cache file. Used when the extractor revision moves. */
  static reset(file: string): void {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
  }

  /**
   * Modification stamps for every indexed file.
   *
   * Deliberately cache-only and not part of the durable record: an mtime is a fact about this
   * machine's filesystem, not about the code, and a record that carried one would differ between
   * two hosts holding identical extractions. The content hash in the record is what identifies
   * the extraction; these stamps only decide which files are worth re-reading, which is what
   * keeps the index level with the working tree instead of with the last commit.
   */
  stamps(): Map<string, { mtimeMs: number; size: number; hash: string }> {
    const rows = this.db.prepare('SELECT path, mtime_ms, size, hash FROM files').all() as Record<string, any>[];
    return new Map(rows.map((row) => [row.path, { mtimeMs: row.mtime_ms, size: row.size, hash: row.hash }]));
  }

  forget(path: string): void {
    for (const table of ['files', 'symbols', 'refs', 'imports']) {
      this.db.prepare(`DELETE FROM ${table} WHERE path = ?`).run(path);
    }
  }

  /** Replaces one file's rows. Callers wrap batches in `transaction` to keep indexing quick. */
  put(record: FileRecord, stamp: { mtimeMs: number; size: number }): void {
    this.forget(record.path);
    this.db.prepare(
      'INSERT INTO files (path, hash, language, lines, mtime_ms, size) VALUES (?, ?, ?, ?, ?, ?)')
      .run(record.path, record.hash, record.language, record.lines,
        Math.floor(stamp.mtimeMs), stamp.size);

    const symbol = this.db.prepare(
      `INSERT INTO symbols (path, name, kind, container, exported, start_line, end_line, start_offset, end_offset)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const entry of record.symbols) {
      symbol.run(record.path, entry.name, entry.kind, entry.container, entry.exported ? 1 : 0,
        entry.startLine, entry.endLine, entry.startOffset, entry.endOffset);
    }

    const reference = this.db.prepare(
      'INSERT INTO refs (path, name, kind, line, from_symbol, member) VALUES (?, ?, ?, ?, ?, ?)');
    for (const entry of record.references) {
      reference.run(record.path, entry.name, entry.kind, entry.line, entry.from, entry.member ? 1 : 0);
    }

    const imported = this.db.prepare(
      'INSERT INTO imports (path, imported, local, source, line) VALUES (?, ?, ?, ?, ?)');
    for (const entry of record.imports) {
      imported.run(record.path, entry.imported, entry.local, entry.source, entry.line);
    }
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  counts(): { files: number; symbols: number; references: number; imports: number } {
    const one = (table: string): number =>
      (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { files: one('files'), symbols: one('symbols'), references: one('refs'), imports: one('imports') };
  }

  definitions(name: string, limit = 20): Definition[] {
    const rows = this.db.prepare(
      `SELECT path, name, kind, container, exported, start_line, end_line, start_offset, end_offset
       FROM symbols WHERE name = ?
       ORDER BY exported DESC,
         CASE kind WHEN 'class' THEN 0 WHEN 'function' THEN 0 WHEN 'interface' THEN 1
                   WHEN 'type' THEN 1 WHEN 'method' THEN 2 ELSE 3 END,
         path
       LIMIT ?`).all(name, limit) as Record<string, any>[];
    return rows.map((row) => ({
      path: row.path, name: row.name, kind: row.kind, container: row.container,
      exported: !!row.exported, startLine: row.start_line, endLine: row.end_line,
      startOffset: row.start_offset, endOffset: row.end_offset,
    }));
  }

  /** Who calls or constructs this name, anywhere in the workspace. */
  callers(name: string, limit = 40): Edge[] {
    const rows = this.db.prepare(
      `SELECT path, line, from_symbol, kind FROM refs
       WHERE name = ? AND kind IN ('call', 'new')
       ORDER BY path, line LIMIT ?`).all(name, limit) as Record<string, any>[];
    return rows.map((row) => ({ path: row.path, line: row.line, from: row.from_symbol, kind: row.kind }));
  }

  /**
   * Module specifier to workspace path, for the imports a file actually writes.
   *
   * Only relative specifiers resolve: a bare specifier is a package, and a package has no file in
   * this workspace to point at. Extension and index candidates mirror what the bundler accepts,
   * and a specifier that names none of them resolves to nothing rather than to a guess.
   */
  resolveSpecifier(fromPath: string, specifier: string): string | null {
    if (!specifier.startsWith('.')) return null;
    const segments = fromPath.split('/').slice(0, -1);
    for (const part of specifier.split('/')) {
      if (part === '.' || part === '') continue;
      if (part === '..') segments.pop();
      else segments.push(part);
    }
    const base = segments.join('/');
    const candidates = [
      base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`,
      base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'),
    ];
    const row = this.db.prepare(
      `SELECT path FROM files WHERE path IN (${candidates.map(() => '?').join(', ')}) LIMIT 1`)
      .get(...candidates) as { path: string } | undefined;
    return row?.path ?? null;
  }

  /**
   * What a definition calls, resolved against the calling file rather than guessed globally.
   *
   * One row per name, not per call site. Resolution follows the only rule TypeScript actually
   * guarantees: a name reaching across files was imported, so the file's own import list decides
   * between same-named definitions before a workspace-wide count does. Each edge carries how it
   * resolved, because an edge found by counting is weaker evidence than one found by following an
   * import, and a reader who cannot tell them apart will over-trust the weak ones.
   */
  callees(definition: Definition, limit = 40): Callee[] {
    const names = this.db.prepare(
      `SELECT r.name AS name, MIN(r.line) AS line, MIN(r.kind) AS kind
       FROM refs r
       WHERE r.path = ? AND r.line >= ? AND r.line <= ? AND r.kind IN ('call', 'new')
         AND r.name <> ?
       GROUP BY r.name ORDER BY line LIMIT ?`)
      .all(definition.path, definition.startLine, definition.endLine, definition.name, limit) as Record<string, any>[];

    const importsHere = this.db.prepare(
      'SELECT imported, local, source FROM imports WHERE path = ?')
      .all(definition.path) as { imported: string; local: string; source: string }[];

    return names.map((row) => {
      const matches = this.db.prepare(
        'SELECT path, start_line FROM symbols WHERE name = ?')
        .all(row.name) as { path: string; start_line: number }[];
      if (!matches.length) {
        return { name: row.name, kind: row.kind, definedAt: null, via: 'unresolved' as const, candidates: 0 };
      }
      const here = matches.find((match) => match.path === definition.path);
      if (here) {
        return {
          name: row.name, kind: row.kind, definedAt: `${here.path}:${here.start_line}`,
          via: 'same-file' as const, candidates: matches.length,
        };
      }
      const imported = importsHere.find((entry) => entry.local === row.name);
      if (imported) {
        const target = this.resolveSpecifier(definition.path, imported.source);
        const match = target && matches.find((candidate) => candidate.path === target);
        if (match) {
          return {
            name: row.name, kind: row.kind, definedAt: `${match.path}:${match.start_line}`,
            via: 'import' as const, candidates: matches.length,
          };
        }
        // Imported from a package, or from a file this index does not hold.
        return {
          name: row.name, kind: row.kind, definedAt: null,
          via: 'unresolved' as const, candidates: matches.length,
        };
      }
      if (matches.length === 1) {
        return {
          name: row.name, kind: row.kind, definedAt: `${matches[0].path}:${matches[0].start_line}`,
          via: 'unique' as const, candidates: 1,
        };
      }
      return {
        name: row.name, kind: row.kind, definedAt: null,
        via: 'ambiguous' as const, candidates: matches.length,
      };
    });
  }

  /** Inheritance and interface edges pointing at this name. */
  subtypes(name: string, limit = 20): Edge[] {
    const rows = this.db.prepare(
      `SELECT path, line, from_symbol, kind FROM refs
       WHERE name = ? AND kind IN ('extends', 'implements')
       ORDER BY path, line LIMIT ?`).all(name, limit) as Record<string, any>[];
    return rows.map((row) => ({ path: row.path, line: row.line, from: row.from_symbol, kind: row.kind }));
  }

  /** Files importing this name. */
  dependents(name: string, limit = 40): Dependent[] {
    const rows = this.db.prepare(
      `SELECT path, source, line, local FROM imports WHERE imported = ?
       ORDER BY path LIMIT ?`).all(name, limit) as Record<string, any>[];
    return rows.map((row) => ({ path: row.path, source: row.source, line: row.line, local: row.local }));
  }

  /**
   * How many edges exist in total, so a clipped list can say what it clipped.
   *
   * A list that silently stops at its limit reads as a complete answer, and a model acting on
   * "this has 40 callers" when it has 112 will draw the wrong conclusion about blast radius.
   */
  totals(name: string): { callers: number; dependents: number; subtypes: number } {
    const count = (sql: string): number =>
      (this.db.prepare(sql).get(name) as { n: number }).n;
    return {
      callers: count("SELECT COUNT(*) AS n FROM refs WHERE name = ? AND kind IN ('call', 'new')"),
      dependents: count('SELECT COUNT(*) AS n FROM imports WHERE imported = ?'),
      subtypes: count("SELECT COUNT(*) AS n FROM refs WHERE name = ? AND kind IN ('extends', 'implements')"),
    };
  }

  /** Names close to a miss, so a wrong guess gets a useful answer instead of nothing. */
  similar(name: string, limit = 10): { name: string; kind: string; path: string }[] {
    const rows = this.db.prepare(
      `SELECT name, kind, path FROM symbols
       WHERE name LIKE ? AND name <> ?
       ORDER BY exported DESC, LENGTH(name) LIMIT ?`)
      .all(`%${name}%`, name, limit) as Record<string, any>[];
    return rows.map((row) => ({ name: row.name, kind: row.kind, path: row.path }));
  }

  close(): void { this.db.close(); }
}

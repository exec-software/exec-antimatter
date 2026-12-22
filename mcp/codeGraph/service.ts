/**
 * The code graph: indexing, incremental refresh, and the queries behind `explore_code`.
 *
 * Three layers, each doing only what it is good at. Enigma holds the extraction, one record per
 * file, in the portable body format. A local SQLite cache answers queries and is disposable. The
 * settings a person actually sets live under Lite's ceilings. The split exists because neither
 * Enigma surface indexes: ENI-0009's `list_keys` has no prefix or cursor and ENI-0006's discovery
 * is a bounded event scan, so a store that is right for durability is wrong for a lookup on the
 * hot path, and the honest arrangement is to say so rather than to pretend one will do both.
 *
 * Freshness is deliberate. A refresh runs at call time and decides what to re-read from stat
 * stamps, so the graph answers about the working tree — including a file edited and not yet
 * committed, which is the case the Spanner original is reported to get wrong.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { FileRecord } from '../../src/api/codeGraph';
import {
  CODE_GRAPH_SCOPE, EXTRACTOR_REVISION, SETTINGS_KEYS, decodeFileRecord, encodeFileRecord, recordKey,
} from '../../src/api/codeGraph';
import { walkFiles } from '../workspace';
import { scanSource } from './scan';
import { GraphCache, type Definition } from './cache';
import { FileRecordStore, LITE_LIMITS, type RecordStore, repoId } from './records';

export interface IndexSummary {
  files: number;
  scanned: number;
  removed: number;
  /** Files whose record could not be stored; the cache still holds their rows. */
  unstored: number;
  milliseconds: number;
  counts: { files: number; symbols: number; references: number; imports: number };
}

export interface ServiceOptions {
  workspace: string;
  /** Private directory holding this workspace's store and cache. */
  home: string;
  /** Injected for tests and, later, for an Enigma-backed store. */
  records?: RecordStore;
  settings?: RecordStore;
}

const SOURCE = /\.(?:ts|tsx)$/;
/** Declaration bundles restate a package's whole surface and swamp real definitions. */
const DECLARATION = /\.d\.ts$/;

export class CodeGraphService {
  private readonly cache: GraphCache;
  private readonly records: RecordStore;
  private readonly settings: RecordStore;
  private readonly cacheFile: string;

  constructor(private readonly options: ServiceOptions) {
    const id = repoId(options.workspace);
    this.cacheFile = join(options.home, 'cache', `${id}.sqlite`);
    this.records = options.records
      ?? new FileRecordStore(join(options.home, 'records', id), CODE_GRAPH_SCOPE);
    this.settings = options.settings
      ?? new FileRecordStore(join(options.home, 'settings'), CODE_GRAPH_SCOPE, LITE_LIMITS);
    // An extractor bump makes every stored body incomplete rather than wrong-by-a-little, so the
    // cache is thrown away instead of being merged with records it cannot interpret.
    const stored = Number(this.settings.get(SETTINGS_KEYS.extractor).body || '0');
    if (stored !== EXTRACTOR_REVISION) GraphCache.reset(this.cacheFile);
    this.cache = new GraphCache(this.cacheFile);
    if (stored !== EXTRACTOR_REVISION) {
      const receipt = this.settings.get(SETTINGS_KEYS.extractor);
      this.settings.put(SETTINGS_KEYS.extractor, String(EXTRACTOR_REVISION), receipt.version);
    }
  }

  /** Workspace-relative, forward slashes, the spelling every record and row uses. */
  private display(absolute: string): string {
    return relative(this.options.workspace, absolute).split(sep).join('/');
  }

  private sources(): { path: string; absolute: string; mtimeMs: number; size: number }[] {
    const found: { path: string; absolute: string; mtimeMs: number; size: number }[] = [];
    for (const absolute of walkFiles(this.options.workspace, { maxFileBytes: 4 * 1024 * 1024 })) {
      if (!SOURCE.test(absolute) || DECLARATION.test(absolute)) continue;
      try {
        const stats = statSync(absolute);
        found.push({ path: this.display(absolute), absolute, mtimeMs: stats.mtimeMs, size: stats.size });
      } catch {
        // A file that vanished between the walk and the stat is simply not indexed.
      }
    }
    return found;
  }

  /**
   * Brings the index level with the working tree.
   *
   * Reads only what the stamps say changed. A changed file is re-scanned, its record is written
   * with a compare-and-set against the version the store reports, and its cache rows are
   * replaced. A store refusal is counted and reported rather than thrown: a durable store that
   * is full or unreachable must not take the query index down with it.
   */
  refresh(options: { full?: boolean } = {}): IndexSummary {
    const started = Date.now();
    const files = this.sources();
    const stamps = options.full ? new Map() : this.cache.stamps();
    const versions = new Map(this.records.listKeys().map((entry) => [entry.key, entry.version]));
    const live = new Set(files.map((file) => file.path));

    let scanned = 0;
    let unstored = 0;
    const pending: { record: FileRecord; stamp: { mtimeMs: number; size: number } }[] = [];

    for (const file of files) {
      const stamp = stamps.get(file.path);
      if (stamp && stamp.mtimeMs === Math.floor(file.mtimeMs) && stamp.size === file.size) continue;
      let source: string;
      try { source = readFileSync(file.absolute, 'utf8'); } catch { continue; }
      const hash = createHash('sha256').update(source).digest('hex');
      if (stamp && stamp.hash === hash) {
        // Touched but unchanged: the stamp moves, the extraction does not -- provided the store
        // still holds it. A missing record means the stamp is the only thing that survived, so
        // fall through and extract again rather than cache a row with nothing behind it.
        const stored = this.read(file.path);
        if (stored) {
          pending.push({ record: stored, stamp: { mtimeMs: file.mtimeMs, size: file.size } });
          continue;
        }
      }
      const record = scanSource(file.path, source);
      scanned += 1;
      pending.push({ record, stamp: { mtimeMs: file.mtimeMs, size: file.size } });
    }

    for (const entry of pending) {
      const key = recordKey(entry.record.path);
      const receipt = this.records.put(key, encodeFileRecord(entry.record), versions.get(key) ?? 0);
      if (receipt.code !== 'ok') unstored += 1;
    }

    const removed: string[] = [];
    for (const key of versions.keys()) {
      const path = key.slice('cg/'.length);
      if (!live.has(path)) removed.push(path);
    }

    this.cache.transaction(() => {
      for (const entry of pending) this.cache.put(entry.record, entry.stamp);
      for (const path of removed) this.cache.forget(path);
    });

    return {
      files: files.length,
      scanned,
      removed: removed.length,
      unstored,
      milliseconds: Date.now() - started,
      counts: this.cache.counts(),
    };
  }

  /** Reads one file's extraction back out of the durable store. */
  private read(path: string): FileRecord | null {
    const receipt = this.records.get(recordKey(path));
    if (!receipt.found) return null;
    try { return decodeFileRecord(receipt.body); } catch { return null; }
  }

  /**
   * Rebuilds the cache from the records alone, touching no source file.
   *
   * This is the claim the three-layer split rests on, so it is a real method and not a comment:
   * if the records are the truth, the index can always be reconstructed from them.
   */
  rebuildFromRecords(): { files: number; milliseconds: number } {
    const started = Date.now();
    GraphCache.reset(this.cacheFile);
    const fresh = new GraphCache(this.cacheFile);
    let files = 0;
    try {
      fresh.transaction(() => {
        for (const entry of this.records.listKeys()) {
          const receipt = this.records.get(entry.key);
          if (!receipt.found) continue;
          let record: FileRecord;
          try { record = decodeFileRecord(receipt.body); } catch { continue; }
          // The stamps are cache-local and absent from a record, so a rebuilt row claims no
          // modification time: the next refresh re-reads the file and restores it.
          fresh.put(record, { mtimeMs: 0, size: -1 });
          files += 1;
        }
      });
    } finally {
      fresh.close();
    }
    return { files, milliseconds: Date.now() - started };
  }

  status(): { backend: string; counts: ReturnType<GraphCache['counts']>; extractor: number } {
    return { backend: this.records.backend, counts: this.cache.counts(), extractor: EXTRACTOR_REVISION };
  }

  /** The one question the tool asks: where is this, who reaches it, what does it reach. */
  explore(name: string, options: { path?: string; limit?: number } = {}): ExploreResult {
    const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
    let definitions = this.cache.definitions(name, limit);
    if (options.path) {
      const wanted = options.path.split(sep).join('/');
      const narrowed = definitions.filter((definition) => definition.path.includes(wanted));
      if (narrowed.length) definitions = narrowed;
    }
    return {
      name,
      definitions,
      callers: this.cache.callers(name, limit * 2),
      subtypes: this.cache.subtypes(name, limit),
      dependents: this.cache.dependents(name, limit * 2),
      callees: definitions.length ? this.cache.callees(definitions[0], limit) : [],
      similar: definitions.length ? [] : this.cache.similar(name),
      totals: this.cache.totals(name),
    };
  }

  /** The exact source of a definition, read from the file rather than kept in the index. */
  source(definition: Definition, maxBytes = 4000): string | null {
    try {
      const absolute = join(this.options.workspace, definition.path);
      const content = readFileSync(absolute, 'utf8');
      const slice = content.slice(definition.startOffset, definition.endOffset);
      return slice.length > maxBytes ? `${slice.slice(0, maxBytes)}\n… [definition continues]` : slice;
    } catch {
      return null;
    }
  }

  close(): void {
    this.cache.close();
    this.records.close();
    this.settings.close();
  }
}

export interface ExploreResult {
  name: string;
  definitions: Definition[];
  callers: ReturnType<GraphCache['callers']>;
  subtypes: ReturnType<GraphCache['subtypes']>;
  dependents: ReturnType<GraphCache['dependents']>;
  callees: ReturnType<GraphCache['callees']>;
  similar: ReturnType<GraphCache['similar']>;
  /** Full edge counts, against which the lists above may be clipped. */
  totals: ReturnType<GraphCache['totals']>;
}

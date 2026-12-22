/**
 * Durable storage for the code graph, shaped like Enigma's record client.
 *
 * The method set here is deliberately Enigma's and not a comfortable one: `get`/`put` with an
 * `expected_version`, receipts carrying `confirmed` and a `code`, and a full ordered
 * `listKeys` with no prefix or cursor, because that is what ENI-0009 offers. Writing the
 * interface this way means the Enigma-backed implementation is a pass-through rather than an
 * adapter hiding an impedance mismatch, and it means the file-backed implementation cannot
 * quietly offer something Enigma will not — a prefix scan, say — that the layers above would
 * then come to depend on.
 *
 * Two stores, one interface. ENI-0012 is explicit that Lite and the full record client share a
 * directory and body format and differ only in bounds, so settings and graph bodies are the same
 * kind of thing stored under different ceilings.
 */
import { createHash } from 'node:crypto';
import {
  closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync,
} from 'node:fs';
import { join } from 'node:path';

/** Enigma reports an outcome rather than throwing; a refusal is confirmed, a failure may not be. */
export interface PutReceipt {
  /** False means the write may or may not have landed: reopen and inspect before retrying. */
  confirmed: boolean;
  /** `ok`, `conflict`, `capacity`, `limit`, `invalid_text`, `scope_mismatch`, … */
  code: string;
  /** The version now stored, when the write was confirmed. */
  version: number;
}

export interface GetReceipt {
  found: boolean;
  body: string;
  /** Zero for an absent key. A stored empty body has a positive version. */
  version: number;
}

export interface KeyEntry {
  key: string;
  version: number;
  length: number;
}

export interface StoreLimits {
  maxKeys: number;
  maxBodyBytes: number;
  maxLiveBytes: number;
}

export interface RecordStore {
  readonly backend: string;
  limits(): StoreLimits;
  get(key: string): GetReceipt;
  put(key: string, body: string, expectedVersion: number): PutReceipt;
  /** Every key, ordered, with no prefix and no cursor — exactly ENI-0009's shape. */
  listKeys(): KeyEntry[];
  close(): void;
}

/** ENI-0012's ceilings, for the settings store. */
export const LITE_LIMITS: StoreLimits = {
  maxKeys: 16,
  maxBodyBytes: 64 * 1024,
  maxLiveBytes: 256 * 1024,
};

/**
 * Graph bodies go to a full record store. One body is one file's extraction, which for a large
 * generated file in this repo runs to a few hundred KiB; the 4 MiB record ceiling is ENI-0009's
 * and is restated rather than invented here.
 */
export const FULL_LIMITS: StoreLimits = {
  maxKeys: 1_000_000,
  maxBodyBytes: 4 * 1024 * 1024,
  maxLiveBytes: 8 * 1024 * 1024 * 1024,
};

interface Manifest {
  format: string;
  scope: string;
  versions: Record<string, number>;
}

const MANIFEST = 'manifest.json';
const BODIES = 'bodies';

/** A key becomes one filename; `/` is the only character the graph's keys add. */
const encodeKey = (key: string): string =>
  `${key.replace(/[^A-Za-z0-9._-]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`)}`;

/**
 * A record store backed by plain files, with Enigma's semantics and Enigma's body bytes.
 *
 * This is the fallback, and it is honest about being one: it keeps the same keys, the same
 * bodies, and the same compare-and-set discipline, so moving a store to Enigma is a replay of
 * `put` calls rather than a conversion. What it does not reproduce is Enigma's durability
 * contract — there is no manifest generation, no lock, and no uncertain-outcome state — so
 * `confirmed` is true whenever the write did not throw, and callers must not read more into it.
 */
export class FileRecordStore implements RecordStore {
  readonly backend = 'file';
  private manifest: Manifest;
  private closed = false;

  constructor(
    private readonly directory: string,
    private readonly scope: string,
    private readonly bounds: StoreLimits = FULL_LIMITS,
  ) {
    mkdirSync(join(directory, BODIES), { recursive: true, mode: 0o700 });
    this.manifest = this.readManifest();
    if (this.manifest.scope !== scope) {
      // ENI-0012 refuses a foreign store before any recovery write; so does this.
      throw new Error(`Code graph store at ${directory} holds scope ${this.manifest.scope}, not ${scope}.`);
    }
  }

  limits(): StoreLimits { return { ...this.bounds }; }

  private readManifest(): Manifest {
    try {
      const value = JSON.parse(readFileSync(join(this.directory, MANIFEST), 'utf8')) as Manifest;
      if (value?.format !== 'enigma.records.v1' || typeof value.scope !== 'string'
          || !value.versions || typeof value.versions !== 'object') {
        throw new Error('unrecognized manifest');
      }
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { format: 'enigma.records.v1', scope: this.scope, versions: {} };
      }
      throw error;
    }
  }

  private writeManifest(): void {
    const temporary = join(this.directory, `${MANIFEST}.${process.pid}.tmp`);
    const body = `${JSON.stringify(this.manifest)}\n`;
    const handle = openSync(temporary, 'w', 0o600);
    try { writeSync(handle, body); } finally { closeSync(handle); }
    renameSync(temporary, join(this.directory, MANIFEST));
  }

  private bodyPath(key: string): string {
    return join(this.directory, BODIES, `${encodeKey(key)}.json`);
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('The code graph record store is closed.');
  }

  get(key: string): GetReceipt {
    this.assertOpen();
    const version = this.manifest.versions[key] ?? 0;
    if (!version) return { found: false, body: '', version: 0 };
    try {
      return { found: true, body: readFileSync(this.bodyPath(key), 'utf8'), version };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { found: false, body: '', version: 0 };
      throw error;
    }
  }

  put(key: string, body: string, expectedVersion: number): PutReceipt {
    this.assertOpen();
    const current = this.manifest.versions[key] ?? 0;
    if (current !== expectedVersion) return { confirmed: true, code: 'conflict', version: current };
    if (body.includes('\u0000')) return { confirmed: true, code: 'invalid_text', version: current };
    const size = Buffer.byteLength(body);
    if (size > this.bounds.maxBodyBytes) return { confirmed: true, code: 'limit', version: current };
    if (!current && Object.keys(this.manifest.versions).length >= this.bounds.maxKeys) {
      return { confirmed: true, code: 'limit', version: current };
    }

    const target = this.bodyPath(key);
    const temporary = `${target}.${process.pid}.tmp`;
    const handle = openSync(temporary, 'w', 0o600);
    try { writeSync(handle, body); } finally { closeSync(handle); }
    renameSync(temporary, target);
    this.manifest.versions[key] = current + 1;
    this.writeManifest();
    return { confirmed: true, code: 'ok', version: current + 1 };
  }

  listKeys(): KeyEntry[] {
    this.assertOpen();
    return Object.keys(this.manifest.versions)
      .sort()
      .map((key) => {
        let length = 0;
        try { length = Buffer.byteLength(readFileSync(this.bodyPath(key), 'utf8')); } catch { length = 0; }
        return { key, version: this.manifest.versions[key], length };
      });
  }

  /** Not part of the Enigma surface: used when an extractor bump invalidates every body. */
  clear(): void {
    this.assertOpen();
    rmSync(join(this.directory, BODIES), { recursive: true, force: true });
    mkdirSync(join(this.directory, BODIES), { recursive: true, mode: 0o700 });
    this.manifest = { format: 'enigma.records.v1', scope: this.scope, versions: {} };
    this.writeManifest();
  }

  close(): void { this.closed = true; }
}

/** Keys the graph stores, so an orphaned body from a deleted file can be found and dropped. */
export function orphanedKeys(store: RecordStore, live: Set<string>): string[] {
  return store.listKeys().map((entry) => entry.key).filter((key) => !live.has(key));
}

/** Stable identifier for a workspace, used to name its store directory. */
export const repoId = (workspace: string): string =>
  createHash('sha256').update(workspace).digest('hex').slice(0, 16);

/** Directory listing helper kept here so the service never reaches into the store's layout. */
export const storeExists = (directory: string): boolean => {
  try { return readdirSync(directory).length > 0; } catch { return false; }
};

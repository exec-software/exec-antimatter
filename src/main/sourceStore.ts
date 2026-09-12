import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ProviderConfig } from '../api/types';

/** How Antimatter reaches a source. Every kind speaks the OpenAI-compatible HTTP API. */
export type SourceKind = 'beholdd' | 'llama-cpp' | 'ollama' | 'openai';

export interface InferenceSource extends ProviderConfig {
  kind: SourceKind;
  createdAt: number;
}

interface StoredSource extends Omit<InferenceSource, 'apiKey'> {
  /** base64 safeStorage blob, used whenever the OS offers an encryption backend. */
  apiKeyCipher?: string;
  /** Plain fallback for machines with no keyring; recorded so the UI can warn. */
  apiKeyPlain?: string;
}

interface StoreFile {
  version: 1;
  sources: StoredSource[];
}

const EMPTY: StoreFile = { version: 1, sources: [] };
let cache: StoreFile | null = null;

const storePath = () => join(app.getPath('userData'), 'sources.json');

const encryptKey = (apiKey: string): Pick<StoredSource, 'apiKeyCipher' | 'apiKeyPlain'> => {
  if (!apiKey) return {};
  if (safeStorage.isEncryptionAvailable()) {
    return { apiKeyCipher: safeStorage.encryptString(apiKey).toString('base64') };
  }
  return { apiKeyPlain: apiKey };
};

const decryptKey = (stored: StoredSource): string => {
  if (stored.apiKeyCipher) {
    try {
      return safeStorage.decryptString(Buffer.from(stored.apiKeyCipher, 'base64'));
    } catch (error) {
      console.error('[sources] could not decrypt a stored API key:', error);
      return '';
    }
  }
  return stored.apiKeyPlain ?? '';
};

const read = (): StoreFile => {
  if (cache) return cache;
  const file = storePath();
  if (!existsSync(file)) {
    cache = { ...EMPTY, sources: [] };
    return cache;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as StoreFile;
    cache = parsed?.version === 1 && Array.isArray(parsed.sources) ? parsed : { ...EMPTY, sources: [] };
  } catch (error) {
    console.error('[sources] unreadable store, starting empty:', error);
    cache = { ...EMPTY, sources: [] };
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

const toSource = (stored: StoredSource): InferenceSource => {
  const { apiKeyCipher: _cipher, apiKeyPlain: _plain, ...rest } = stored;
  return { ...rest, apiKey: decryptKey(stored) };
};

const toStored = (source: InferenceSource): StoredSource => {
  const { apiKey, ...rest } = source;
  return { ...rest, ...encryptKey(apiKey ?? '') };
};

export const list = (): InferenceSource[] => read().sources.map(toSource);

/**
 * Adds a source, or replaces the one with the same id in place.
 *
 * Replacing in place matters beyond cosmetics: filtering and appending moved a source to the
 * end of the list every time its models were refreshed, and anything treating the first source
 * as the default — the orchestrator's provider fallback — silently changed which one that was.
 */
export const save = (source: InferenceSource): InferenceSource => {
  const current = read();
  const stored = toStored(source);
  const index = current.sources.findIndex((entry) => entry.id === source.id);
  const sources =
    index === -1
      ? [...current.sources, stored]
      : [...current.sources.slice(0, index), stored, ...current.sources.slice(index + 1)];

  write({ ...current, sources });
  return source;
};

export const remove = (id: string) => {
  const current = read();
  write({ ...current, sources: current.sources.filter((entry) => entry.id !== id) });
};

export const storeLocation = () => storePath();

export const keysAreEncrypted = () => safeStorage.isEncryptionAvailable();

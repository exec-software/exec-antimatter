import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from './privateState';

/**
 * The model chat opens on: the one last picked, which is what a new conversation starts with and
 * what an unpinned agent answers on before anyone has sent a message.
 *
 * It used to live in the renderer's localStorage. Chromium keys that by origin, so `npm run dev`
 * on :5173, a second dev server that landed on :5174 and the built app on file:// each remembered
 * a different model, and the main process, which runs scheduled agents with no window open,
 * remembered none. Kept here, it is one choice per install, readable before any window exists.
 */

export interface ModelChoice {
  providerId: string;
  /** Empty when the source was picked before it listed any model. */
  modelId: string;
}

interface StoreFile extends ModelChoice {
  version: 1;
}

/** Electron owns the real userData path; main sets it once at startup. */
let configPath = join(homedir(), '.antimatter', 'model.json');
/** Undefined until the file has been read; null once it is known there is no choice. */
let cache: ModelChoice | null | undefined;

export const useConfigPath = (path: string): void => {
  configPath = path;
  cache = undefined;
};

/** A choice with no source is no choice at all. */
const isChoice = (value: Partial<ModelChoice> | null | undefined): value is ModelChoice =>
  !!value && typeof value.providerId === 'string' && !!value.providerId && typeof value.modelId === 'string';

export function read(): ModelChoice | null {
  if (cache !== undefined) return cache;
  const ownsDirectory = migratePrivateDirectory(dirname(configPath));
  if (!existsSync(configPath)) return (cache = null);
  if (ownsDirectory) migratePrivateFile(configPath);
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<StoreFile> | null;
    cache = parsed?.version === 1 && isChoice(parsed) ? { providerId: parsed.providerId, modelId: parsed.modelId } : null;
  } catch (error) {
    console.error('[model] unreadable choice, starting without one:', error);
    cache = null;
  }
  return cache;
}

export function save(choice: ModelChoice): ModelChoice {
  if (!isChoice(choice)) throw new Error('A model choice needs the source it is on.');
  const next: StoreFile = { version: 1, providerId: choice.providerId, modelId: choice.modelId };
  writePrivateFileAtomic(configPath, `${JSON.stringify(next, null, 2)}\n`);
  cache = { providerId: next.providerId, modelId: next.modelId };
  return cache;
}

/** Forget a choice whose app-managed source can no longer be offered. */
export function clear(): void {
  rmSync(configPath, { force: true });
  cache = null;
}

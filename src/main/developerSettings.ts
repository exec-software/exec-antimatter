import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { migratePrivateDirectory, migratePrivateFile, writePrivateFileAtomic } from './privateState';
import {
  DEFAULT_AUTO_CONTINUE,
  normalizeAutoContinue,
  type AutoContinueSettings,
} from './autoContinue';

/**
 * Developer settings: the switches that change how a turn is run.
 *
 * Kept apart from Settings, and from a model profile, because that is what they are. A profile
 * describes a model — its window, its output ceiling, its brief. These describe Antimatter's own
 * behaviour around whatever model is answering, they are the sort of thing you turn on to get
 * through an evening's work with a smaller model, and they are the sort of thing that should be
 * easy to find and turn off again when it turns out to have been a bad idea.
 *
 * In the main process rather than the renderer, for the same reason the model choice is: this is
 * one setting per install, and it has to be readable before any window exists, because an agent
 * or a scheduled run is a turn too.
 */

export interface DeveloperSettings {
  autoContinue: AutoContinueSettings;
}

interface StoreFile extends DeveloperSettings {
  version: 1;
}

export const DEFAULT_DEVELOPER_SETTINGS: DeveloperSettings = {
  autoContinue: DEFAULT_AUTO_CONTINUE,
};

/** Electron owns the real userData path; main sets it once at startup. */
let configPath = join(homedir(), '.antimatter', 'developer.json');
let cache: DeveloperSettings | null = null;

export const useConfigPath = (path: string): void => {
  configPath = path;
  cache = null;
};

export function normalize(value: unknown): DeveloperSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<DeveloperSettings>;
  return { autoContinue: normalizeAutoContinue(source.autoContinue) };
}

export function read(): DeveloperSettings {
  if (cache) return cache;
  const ownsDirectory = migratePrivateDirectory(dirname(configPath));
  if (!existsSync(configPath)) return (cache = DEFAULT_DEVELOPER_SETTINGS);
  if (ownsDirectory) migratePrivateFile(configPath);
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<StoreFile> | null;
    cache = parsed?.version === 1 ? normalize(parsed) : DEFAULT_DEVELOPER_SETTINGS;
  } catch (error) {
    // A setting nobody can read is a setting that is off, which is the safe reading of every one
    // of these: the default behaviour is what Antimatter does without being asked.
    console.error('[developer] unreadable settings, using defaults:', error);
    cache = DEFAULT_DEVELOPER_SETTINGS;
  }
  return cache;
}

export function save(next: unknown): DeveloperSettings {
  const settings = normalize(next);
  const file: StoreFile = { version: 1, ...settings };
  writePrivateFileAtomic(configPath, `${JSON.stringify(file, null, 2)}\n`);
  cache = settings;
  return settings;
}

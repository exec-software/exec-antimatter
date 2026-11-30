import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, sep } from 'node:path';
import { writePrivateFileAtomic } from './privateState';
import { location as universesRoot } from './universes';
import {
  applyProductionEdits,
  emptyProduction,
  normalizeProduction,
  summarizeProduction,
  PRODUCTION_SHOT_LIMIT,
  PRODUCTION_TAKE_LIMIT,
  type Production,
  type ProductionEdit,
  type ProductionSummary,
} from '../api/movie';
import type { OneOffTake } from '../api/generators';

export type { ProductionSummary } from '../api/movie';

/**
 * Productions, one JSON document each.
 *
 * Under the Movie universe's own root rather than in a workspace, because a film is not a
 * project artefact and nothing here should turn up in a diff. Assets live beside the documents,
 * one directory per production, so deleting a production takes its renders with it — tens of
 * gigabytes of takes that outlive the thing they belonged to is the worst kind of litter.
 *
 * Read-modify-write in main for the same reason the whiteboard does it: a render finishing and a
 * person dragging a shot are two writers, and two renderer-side whole-document writes would each
 * lose the other's.
 */

const movieRoot = () => join(universesRoot(), 'movie');
const documentsDir = () => join(movieRoot(), 'productions');

/** Where a production's own media lives. Public, because the generator queue writes into it. */
export const assetsDir = (productionId: string): string => join(movieRoot(), 'assets', assertProductionId(productionId));

/**
 * Where renders that belong to no production go.
 *
 * A sibling of the productions rather than a directory inside one, because a one-off is not an
 * orphan waiting to be adopted — it is the normal case for someone who wanted a clip and not a
 * film. Making it a production's leftovers would mean creating a production to avoid one.
 */
export const oneOffDir = (): string => join(movieRoot(), 'one-offs');

/** A production id reaches a file name and a directory name, so it is strict. */
export function assertProductionId(value: unknown): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) throw new Error('Invalid production id.');
  return id;
}

const pathFor = (productionId: string): string => join(documentsDir(), `${productionId}.json`);

export function list(): ProductionSummary[] {
  const directory = documentsDir();
  if (!existsSync(directory)) return [];
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const summaries: ProductionSummary[] = [];
  for (const name of names.slice(0, 500)) {
    const id = name.slice(0, -'.json'.length);
    try {
      assertProductionId(id);
      summaries.push(summarizeProduction(read(id)));
    } catch {
      // A document nobody can read is left out of the list rather than breaking it.
    }
  }
  // Most recently worked on first: the list is how you get back to what you were doing.
  return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function read(productionId: string): Production {
  const id = assertProductionId(productionId);
  const file = pathFor(id);
  if (!existsSync(file)) return emptyProduction(id, '');
  try {
    return normalizeProduction(JSON.parse(readFileSync(file, 'utf8')), id);
  } catch (error) {
    // The file is left alone: overwriting it would destroy the only copy of whatever was
    // salvageable by hand, and a production is weeks of someone's work.
    console.error(`[movie] unreadable production ${id}, showing an empty one:`, error);
    return emptyProduction(id, '');
  }
}

/** Mutation must never recreate a deleted production or overwrite an unreadable document. */
export function requireProduction(productionId: string): Production {
  const id = assertProductionId(productionId);
  const file = pathFor(id);
  const stats = lstatSync(file, { throwIfNoEntry: false });
  if (!stats?.isFile() || stats.isSymbolicLink() || stats.size > 32 * 1024 * 1024) {
    throw new Error('This production is missing or unreadable. Open an existing production first.');
  }
  let value: unknown;
  try { value = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('This production could not be read. Its saved contents have been preserved.'); }
  const source = value as Partial<Production> | null;
  if (!source || source.version !== 1 || source.id !== id || !Array.isArray(source.shots) || !Array.isArray(source.cut)) {
    throw new Error('This production is not a supported document. Its saved contents have been preserved.');
  }
  return normalizeProduction(source, id);
}

export function validateRenderDestination(productionId: string, shotId: string): void {
  const production = requireProduction(productionId);
  const shot = production.shots.find((entry) => entry.id === shotId);
  if (!shot) { throw new Error('This shot no longer exists. Choose a shot before rendering.'); }
  if (shot.takes.length >= PRODUCTION_TAKE_LIMIT) {
    throw new Error('This shot has reached its take limit. Remove a take before rendering another.');
  }
}

export function attachGeneratedTake(productionId: string, shotId: string, take: Record<string, unknown>): Production {
  validateRenderDestination(productionId, shotId);
  const current = requireProduction(productionId);
  const next = applyProductionEdits(current, [{ op: 'add-take', shotId, take }]);
  const previous = current.shots.find((entry) => entry.id === shotId)!;
  const attached = next.shots.find((entry) => entry.id === shotId)!;
  if (attached.takes.length !== previous.takes.length + 1 || !attached.takes.some((entry) => entry.id === take.id)) {
    throw new Error('The generated take could not be attached to this shot.');
  }
  return save(productionId, next);
}

/** Copy owned library media so deleting the one-off cannot break a production's cut. */
export function adoptOneOff(productionId: string, take: OneOffTake): Production {
  const current = requireProduction(productionId);
  if (current.shots.length >= PRODUCTION_SHOT_LIMIT) {
    throw new Error('This production has reached its shot limit. Remove a shot before adding another.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.(mp4|webm|mov|m4v)$/i.test(take.path)) {
    throw new Error('This render has an invalid media path.');
  }
  const library = oneOffDir();
  const libraryStats = lstatSync(library, { throwIfNoEntry: false });
  const source = join(library, take.path);
  const sourceStats = lstatSync(source, { throwIfNoEntry: false });
  if (!libraryStats?.isDirectory() || libraryStats.isSymbolicLink() || !sourceStats?.isFile() || sourceStats.isSymbolicLink()
    || sourceStats.size < 1 || sourceStats.size > 512 * 1024 * 1024) {
    throw new Error('This render’s media is missing or unreadable.');
  }
  const destination = assetsDir(productionId);
  mkdirSync(destination, { recursive: true });
  const destinationStats = lstatSync(destination);
  const ownedRoot = realpathSync(movieRoot());
  if (!destinationStats.isDirectory() || destinationStats.isSymbolicLink()
    || !realpathSync(destination).startsWith(ownedRoot + sep) || !realpathSync(library).startsWith(ownedRoot + sep)) {
    throw new Error('Movie media must stay inside its library.');
  }
  const id = randomUUID();
  const name = `import-${id}.${take.path.split('.').pop()!.toLowerCase()}`;
  const target = join(destination, name);
  const shotId = `shot-${id}`;
  const takeId = `take-${id}`;
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  try {
    const next = applyProductionEdits(current, [
      { op: 'add-shot', shot: { id: shotId, slug: take.label, intent: '', prompt: take.prompt,
        seconds: take.seconds, author: { kind: 'person' }, at: new Date().toISOString(), selectedTakeId: takeId,
        takes: [{ id: takeId, path: name, seconds: take.seconds, width: take.width, height: take.height,
          audio: take.audio === true, prompt: take.prompt, generatorId: take.generatorId, at: take.at,
          ...(take.seed === null ? {} : { seed: take.seed }), notes: take.notes ?? [],
          author: { kind: 'generator', name: take.generatorId } }] } },
      { op: 'cut-insert', shotId, before: null },
    ]);
    if (!next.shots.some((entry) => entry.id === shotId && entry.selectedTakeId === takeId)) {
      throw new Error('The generated clip could not be added to this production.');
    }
    return save(productionId, next);
  } catch (error) {
    rmSync(target, { force: true });
    throw error;
  }
}

export function save(productionId: string, production: unknown): Production {
  const id = assertProductionId(productionId);
  const settled = normalizeProduction(production, id);
  mkdirSync(documentsDir(), { recursive: true });
  writePrivateFileAtomic(pathFor(id), `${JSON.stringify(settled, null, 2)}\n`);
  return settled;
}

export function create(title: unknown): Production {
  const id = `prod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const production = emptyProduction(id, typeof title === 'string' ? title.trim() : '');
  mkdirSync(assetsDir(id), { recursive: true });
  return save(id, production);
}

export function edit(productionId: string, edits: readonly ProductionEdit[]): Production {
  const id = assertProductionId(productionId);
  const next = applyProductionEdits(requireProduction(id), edits);
  return save(id, next);
}

/**
 * Delete a production and everything it owns.
 *
 * Its assets go with it. That is the dangerous half of this function, and it is why the caller
 * is expected to have asked first: there is no second copy of a render.
 */
export function remove(productionId: string): void {
  const id = assertProductionId(productionId);
  rmSync(pathFor(id), { force: true });
  rmSync(assetsDir(id), { recursive: true, force: true });
}

/** Bytes a production's assets occupy, for the page that offers to delete it. */
export function assetBytes(productionId: string): number {
  const directory = assetsDir(productionId);
  if (!existsSync(directory)) return 0;
  let total = 0;
  const walk = (path: string, depth: number): void => {
    if (depth > 4) return;
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      // Symbolic links are not followed: a production's size must not be another disk's size.
      if (entry.isSymbolicLink()) continue;
      const child = join(path, entry.name);
      if (entry.isDirectory()) walk(child, depth + 1);
      else if (entry.isFile()) {
        try {
          total += statSync(child).size;
        } catch {
          // A file that vanished mid-walk contributes nothing rather than failing the total.
        }
      }
    }
  };
  walk(directory, 0);
  return total;
}

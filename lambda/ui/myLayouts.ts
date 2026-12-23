/**
 * Arrangements somebody made, filed under the package they are for.
 *
 * The shelf already keeps arrangements, and keeps them flat: they are *yours*, in a list, with
 * no opinion about what they are of. That is right for a desk you assembled out of four
 * different packages and wrong for the case this is about -- "I did not like any of the layouts
 * Antimatter ships, so I made one" -- where the arrangement is plainly about Antimatter and
 * belongs where you will look for it, which is under Antimatter.
 *
 * So: the same object as a shipped view, stored here instead of in a package, and merged into
 * the entry when the launcher draws it. `mine` is what tells them apart, and the surface sets
 * it -- a package can declare neither it nor a lie about it. See LAM-0011.
 *
 * Kept out of `core/packages.ts` deliberately: that file is pure and this one talks to storage.
 */
import type { Lattice } from '../core/lattice';
import type { ShippedView } from '../core/packages';

const KEY = 'antimatter.lambda.layouts';

interface Stored {
  id: string;
  pack: string;
  title: string;
  says: string;
  tags?: string[];
  lattice: Lattice;
}

let cache: Stored[] | null = null;
const listeners = new Set<() => void>();
let revision = 0;

function load(): Stored[] {
  if (cache) return cache;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed) ? parsed : [];
  } catch {
    /* A layout that cannot be read is not a reason to have no layouts. */
    cache = [];
  }
  return cache;
}

function keep(next: Stored[]): void {
  cache = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* Out of room or no storage: the layout is still live for this session. */
  }
  revision += 1;
  for (const listener of listeners) listener();
}

export const layoutsRevision = (): number => revision;

export function subscribeLayouts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The ones filed under a package, as views the launcher can show beside the shipped ones. */
export function myLayouts(pack: string): ShippedView[] {
  return load()
    .filter((entry) => entry.pack === pack)
    .map((entry) => ({
      id: entry.id,
      title: entry.title,
      says: entry.says,
      tags: entry.tags,
      mine: true,
      /* A copy each time it is opened, so opening one twice is two arrangements and not one
         shared object that the first use has already edited. */
      build: () => JSON.parse(JSON.stringify(entry.lattice)) as Lattice,
    }));
}

/** Files the page as it is now under a package. Returns the id it was given. */
export function saveLayout(pack: string, title: string, lattice: Lattice, says?: string): string {
  const id = `mine-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  keep([...load(), {
    id,
    pack,
    title,
    says: says ?? 'Yours, saved from the page as it was.',
    tags: ['yours'],
    lattice: JSON.parse(JSON.stringify(lattice)) as Lattice,
  }]);
  return id;
}

export function removeLayout(id: string): boolean {
  const before = load();
  const after = before.filter((entry) => entry.id !== id);
  if (after.length === before.length) return false;
  keep(after);
  return true;
}

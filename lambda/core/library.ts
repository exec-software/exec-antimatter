/**
 * Saved arrangements.
 *
 * The root page is the only page. These are not other pages to live in and switch between -- that
 * would be windows again, wearing a different hat. They are arrangements of the one page, kept so
 * that the work you set up for a job is there the next time you do that job. Opening one loads it
 * into the root page; there is still only ever one surface.
 *
 * Linux desktops already have the gesture: an overview that shows what you have and lets you pick.
 * Borrowing it means a saved arrangement is something you look at and recognise rather than
 * something you remember the name of.
 *
 * Plain data, searchable with the same ranking as everything else.
 */
import type { Lattice } from './lattice';
import { rank, type Searchable } from './search';

export const LIBRARY_VERSION = 1;

export interface View {
  id: string;
  name: string;
  /** What it is for, in the person's own words. Optional, and usually empty. */
  note?: string;
  lattice: Lattice;
  updatedAt: number;
}

export interface Library {
  version: number;
  views: View[];
  activeId: string;
}

export const viewId = (): string =>
  `view-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;

/** A library holding one arrangement: what a first run, or a migration, produces. */
export function libraryOf(lattice: Lattice, name = lattice.name): Library {
  const id = viewId();
  return {
    version: LIBRARY_VERSION,
    views: [{ id, name, lattice, updatedAt: Date.now() }],
    activeId: id,
  };
}

export const activeView = (library: Library): View | undefined =>
  library.views.find((view) => view.id === library.activeId);

/** Writes the lattice back to whichever view is open. Every edit lands somewhere. */
export function recordActive(library: Library, lattice: Lattice): Library {
  let found = false;
  const views = library.views.map((view) => {
    if (view.id !== library.activeId) return view;
    found = true;
    return { ...view, lattice, updatedAt: Date.now() };
  });
  // An active id naming nothing would silently discard every edit, so adopt the lattice instead.
  if (!found) {
    const id = viewId();
    return {
      ...library,
      views: [...views, { id, name: lattice.name, lattice, updatedAt: Date.now() }],
      activeId: id,
    };
  }
  return { ...library, views };
}

export function addView(library: Library, name: string, lattice: Lattice): Library {
  const id = viewId();
  return {
    ...library,
    views: [...library.views, { id, name: name.trim() || 'Untitled', lattice, updatedAt: Date.now() }],
    activeId: id,
  };
}

export function renameView(library: Library, id: string, name: string): Library {
  const trimmed = name.trim();
  if (!trimmed) return library;
  return {
    ...library,
    views: library.views.map((view) => (view.id === id ? { ...view, name: trimmed } : view)),
  };
}

/**
 * Removes one, and never leaves the library empty.
 *
 * Something has to be open, because the root page is the only page and it cannot show nothing.
 */
export function removeView(library: Library, id: string): Library {
  if (library.views.length <= 1) return library;
  const views = library.views.filter((view) => view.id !== id);
  const activeId = library.activeId === id ? views[0].id : library.activeId;
  return { ...library, views, activeId };
}

export const openView = (library: Library, id: string): Library =>
  (library.views.some((view) => view.id === id) ? { ...library, activeId: id } : library);

/**
 * The id one step along the shelf: what a flick forward or back lands on.
 *
 * ## Why it wraps
 *
 * An album has a first page and a last one, so stopping at the end is the honest reading. It is
 * also the wrong one here. Most people keep two or three arrangements and spend their time going
 * between them, and with a hard stop the same chord works going one way and does nothing coming
 * back -- which reads as a broken key rather than as an edge. The shelf is short enough that a
 * ring never loses you, and the switcher says where you are anyway.
 *
 * An active id naming nothing lands on the first arrangement rather than the second: the chord
 * should go somewhere sensible, not count from a place that does not exist.
 */
export function neighbourView(library: Library, step: number): string {
  if (library.views.length === 0) return library.activeId;
  const index = library.views.findIndex((view) => view.id === library.activeId);
  if (index < 0) return library.views[0].id;
  const count = library.views.length;
  return library.views[((index + step) % count + count) % count].id;
}

/**
 * What an arrangement is for, in the person's own words.
 *
 * The field has been in `View` and in the search index since the shelf existed, and nothing has
 * ever been able to write it -- so every arrangement was findable by a description none of them
 * could have. This is the writer.
 *
 * Emptying it removes it, where emptying a name is refused. A name is how an arrangement is
 * referred to and it must be something; a note is a thing you may be finished with, and storing
 * an empty string would leave an arrangement claiming to have a description.
 */
export function describeView(library: Library, id: string, note: string): Library {
  const trimmed = note.trim();
  return {
    ...library,
    views: library.views.map((view) => {
      if (view.id !== id) return view;
      const next: View = { ...view };
      if (trimmed) next.note = trimmed;
      else delete next.note;
      return next;
    }),
  };
}

/** Ranked, so a long shelf of arrangements stays findable. */
export function searchViews(library: Library, query: string): View[] {
  const searchable: (Searchable & { view: View })[] = library.views.map((view) => ({
    view,
    id: view.id,
    title: view.name,
    description: view.note ?? '',
    category: 'Arrangements',
    keywords: [],
  }));
  return rank(searchable, query).map((entry) => entry.view);
}

/** Reads whatever was stored, including the single lattice that came before the library. */
export function readLibrary(raw: string | null, fallback: () => Lattice): Library {
  if (!raw) return libraryOf(fallback());
  try {
    const parsed = JSON.parse(raw) as Partial<Library> & { root?: unknown };
    // The shape before views existed was a bare lattice. Keep it rather than discard it.
    if (parsed && parsed.root && !parsed.views) {
      return libraryOf(parsed as unknown as Lattice);
    }
    if (!parsed?.views?.length) return libraryOf(fallback());
    return {
      version: LIBRARY_VERSION,
      views: parsed.views,
      activeId: parsed.views.some((view) => view.id === parsed.activeId)
        ? parsed.activeId!
        : parsed.views[0].id,
    };
  } catch {
    return libraryOf(fallback());
  }
}

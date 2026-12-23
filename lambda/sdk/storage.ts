/**
 * The pool: one place, tagged.
 *
 * Scope: desktop. Specification only, and written now precisely because it is far off -- the
 * surface has to be designed as though this were already true, and the reasoning is the part
 * that gets lost between deciding something and building it.
 *
 * Anomalous has no protected directories, because it has no meaningful directories at all. Every
 * file is a base file at the root of the drive. A manager tags them, and **browsing is searching
 * the pool by tag**. Applications group their files by tagging them. Hidden and system files
 * still exist as ideas -- they are tags that get acted on, rather than places with different
 * rules.
 *
 * ## Why, in one paragraph
 *
 * A directory is a claim that a thing is *in* one place, which forces a single answer to a
 * question that usually has several: is this screenshot mine, or the project's, or last
 * Tuesday's, or the one I sent to somebody? Filing makes you choose, and the choice is wrong for
 * every use except the one you had in mind while making it. A tag is a property of the thing, so
 * it survives being copied, moved, converted and passed on -- which is also why permission is
 * tagged rather than filed (`permission.ts`): the failure mode of directory-based permission is
 * that a copy launders it.
 */
import type { Actor, Label, Verdict } from './permission';

/** What a file is. No path, deliberately: there is nowhere for a path to point. */
export interface Item {
  id: string;
  /** What it is called. Not unique, not an address, and not where it lives. */
  name: string;
  /** Bytes, kind, when it changed -- the facts a lens might sort or filter by. */
  size: number;
  kind: string;
  changedAt: number;
  /** Everything else is a tag, including the ones the system acts on. */
  tags: readonly Tag[];
  /** What this is, for permission. Travels with the item, not with where it sits. */
  label?: Label;
}

/**
 * A tag.
 *
 * Namespaced so that a package's tags cannot collide with a person's or the system's, and so
 * that "which of these did Antimatter put here" is answerable. `system.hidden` is a tag like any
 * other; what makes it special is only that a lens chooses to act on it.
 */
export interface Tag {
  /** `project`, `system`, a package id, or `me` for one a person applied by hand. */
  scope: string;
  name: string;
  /** For tags that carry one, such as `project:name=antimatter`. */
  value?: string;
}

/**
 * A saved search, which is what a folder turns into.
 *
 * The honest replacement for a directory: a question rather than a place. The thing people
 * actually wanted from a folder was "show me these together", and that survives here, while the
 * thing they did not want -- having to decide, once, which single group a file belongs to -- does
 * not.
 */
export interface Lens {
  id: string;
  title: string;
  /** Tags all of which must be present. */
  all?: readonly Tag[];
  /** Tags any of which will do. */
  any?: readonly Tag[];
  /** Tags that exclude. How `system.hidden` stops being shown without being a different place. */
  none?: readonly Tag[];
  /** Free text, matched against names and contents by the manager. */
  text?: string;
}

/**
 * The manager.
 *
 * Called intelligent because tagging by hand does not scale past the first afternoon, and a pool
 * nobody has tagged is a single enormous directory, which is the thing this replaces. It reads
 * what arrives and proposes tags; a person or an agent confirms, corrects or ignores.
 *
 * It must be possible to work entirely without it. A pool whose only index is a model is a pool
 * you cannot search when the model is down, and the first time that happens is the last time
 * anybody trusts it.
 */
export interface Manager {
  /** What this item appears to be, before anybody has said. Proposals, not decisions. */
  propose(item: Item): Promise<readonly Tag[]>;
  apply(item: string, tags: readonly Tag[], actor: Actor): Promise<Verdict>;
  remove(item: string, tags: readonly Tag[], actor: Actor): Promise<Verdict>;
}

export interface Pool {
  /** Browsing. There is no other kind. */
  find(lens: Lens, actor: Actor): Promise<readonly Item[]>;
  get(id: string, actor: Actor): Promise<Item | null>;
  /**
   * Every tag in use, with how many items carry it.
   *
   * What a file browser's sidebar is made of once there are no folders: the vocabulary the pool
   * has actually accumulated, rather than a tree somebody designed in advance.
   */
  vocabulary(actor: Actor): Promise<readonly { tag: Tag; items: number }[]>;
  lenses(): Promise<readonly Lens[]>;
  saveLens(lens: Lens, actor: Actor): Promise<Verdict>;
}

/**
 * What this asks of the surface, which is the part that affects Lambda now.
 *
 * The root page is the only location: not the main one, not the default one. All context comes
 * from it, there is nowhere else to be, and so the surface never has to answer "where am I" or
 * offer a way back. A file browser here is a lens over the pool in exactly the way the desktop
 * is a lens over the lattice -- same shape, same vocabulary, no second kind of window to learn.
 */
export interface SurfaceContract {
  readonly oneLocation: true;
  readonly browsingIsSearching: true;
  readonly hiddenIsATag: true;
}

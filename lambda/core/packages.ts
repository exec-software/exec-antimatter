/**
 * What is installed.
 *
 * Scope: desktop. Pure.
 *
 * A package is a kit (LAM-0004): pieces, plus instructions for assembling them into the thing
 * the authors had in mind. Follow the instructions and you get the flower. Take a section out
 * and wire it into another kit and that is the expected advanced path, not a hack.
 *
 * ## Why this is not an application registry
 *
 * The distinction the whole design rests on. An application registry answers "what can I launch",
 * and the answer is a list of things each of which takes over a screen. This answers two
 * questions at once:
 *
 * - *What can I run?* -- the shipped views, which work on arrival.
 * - *What can I use?* -- the blocks, individually, wired to whatever else is installed.
 *
 * Somebody who wants the whole of Antimatter drags Antimatter. Somebody who wants only its
 * vitals in a logging dashboard takes that one block. Neither is the degenerate case of the
 * other, and today the second requires a feature request to whoever wrote the first.
 *
 * ## Why a block knows what it is for
 *
 * `does` is a sentence, in plain words, and it is not decoration. On Anomalous the thing most
 * likely to be choosing a block is a model that has never seen this package -- it was installed
 * after the model shipped, which is the ordinary case -- so the description is load-bearing
 * infrastructure rather than documentation. It is the small version of the knowledge a package
 * carries (`sdk/module.ts`).
 */
import type { Lattice } from './lattice';

/** One piece of a kit. */
export interface Block {
  /** The atom it places, when it has a view. */
  atom?: string;
  id: string;
  title: string;
  /** One sentence, read by a person browsing and by a model choosing. */
  does: string;
  /** What it can be wired by, summarised for the launcher: the full truth is on the atom spec. */
  gives?: readonly string[];
  takes?: readonly string[];
}

/** An arrangement the authors shipped: the instructions on the box. */
export interface ShippedView {
  id: string;
  title: string;
  /** What you get, in plain words. Shown under the name, because a name is not a preview. */
  says: string;
  /** Built on demand: a view that is cheap to describe can be expensive to construct. */
  build(): Lattice;
  /** The one you get by dragging the package itself onto the surface. */
  default?: boolean;
  /**
   * What this arrangement is for, in a word or two.
   *
   * The developer's opinion about how to hold their own kit, said out loud: *editing*,
   * *debugging*, *the pieces*, *as an application*. An IDE would ship one for writing code and
   * another for chasing a bug, the second with the panels loose and the wiring already made,
   * and a person choosing between them needs more than two product names to go on.
   *
   * Free text for now. The vocabulary is open -- see LAM-0011.
   */
  tags?: readonly string[];
  /**
   * True for an arrangement somebody made here rather than one that arrived in the package.
   *
   * Set by the surface, never by a package. It is what lets a person's own arrangement sit
   * under the same entry as the developer's without pretending to have shipped with it.
   */
  mine?: boolean;
}

export interface Package {
  id: string;
  title: string;
  /** Who made it. Shown plainly: provenance is a thing people are entitled to see at a glance. */
  by: string;
  says: string;
  version: string;
  blocks: readonly Block[];
  views: readonly ShippedView[];
}

const installed = new Map<string, Package>();

let revision = 0;
const listeners = new Set<() => void>();

/**
 * Take a package away.
 *
 * Here because packages are derived from things that can be switched off while the surface is
 * open. A plugin that is disabled and leaves its package behind is worse than one that never
 * declared itself: the launcher would offer blocks whose atoms no longer exist.
 */
export function uninstall(id: string): boolean {
  if (!installed.delete(id)) return false;
  revision += 1;
  for (const listener of listeners) listener();
  return true;
}

export function install(pack: Package): void {
  installed.set(pack.id, pack);
  revision += 1;
  for (const listener of listeners) listener();
}

/**
 * The catalogue changes, and anything showing it has to be told.
 *
 * Found the hard way: the launcher computed its list once, on the render before the shipped
 * packages were installed, and had no reason to compute it again -- its only dependency was the
 * search box, which nobody had typed in. So the one screen whose whole job is listing what is
 * installed listed nothing, and looked like a screen with nothing installed rather than a broken
 * one. It showed packages when opened as a *card*, because a card mounts later, which is exactly
 * the kind of difference that makes a bug like this survive being looked at.
 *
 * Installing is not a one-time event at startup. A package can arrive at any moment, which is
 * the entire premise.
 */
export function packagesRevision(): number {
  return revision;
}

export function subscribePackages(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const packages = (): readonly Package[] => [...installed.values()];

export const packageOf = (id: string): Package | undefined => installed.get(id);

/** The view you get by dragging the package on, or its first if none is marked. */
export const defaultView = (pack: Package): ShippedView | undefined =>
  pack.views.find((view) => view.default) ?? pack.views[0];

export interface Found {
  pack: Package;
  blocks: readonly Block[];
  views: readonly ShippedView[];
}

/**
 * Search across everything installed.
 *
 * Matches the package, its blocks and its views together, because somebody typing "chat" does
 * not know in advance whether what they want is a package, a piece or an arrangement -- and
 * making them pick a category first is asking them to answer the question they came to ask.
 */
export function search(query: string, within: readonly Package[] = packages()): Found[] {
  const needle = query.trim().toLowerCase();
  const found: Found[] = [];
  for (const pack of within) {
    const hitsPack = !needle
      || pack.title.toLowerCase().includes(needle)
      || pack.says.toLowerCase().includes(needle)
      || pack.id.toLowerCase().includes(needle);

    const blocks = hitsPack ? pack.blocks : pack.blocks.filter((block) =>
      block.title.toLowerCase().includes(needle)
      || block.does.toLowerCase().includes(needle)
      || (block.gives ?? []).some((type) => type.toLowerCase().includes(needle))
      || (block.takes ?? []).some((type) => type.toLowerCase().includes(needle)));

    const views = hitsPack ? pack.views : pack.views.filter((view) =>
      view.title.toLowerCase().includes(needle) || view.says.toLowerCase().includes(needle));

    if (hitsPack || blocks.length || views.length) found.push({ pack, blocks, views });
  }
  return found;
}

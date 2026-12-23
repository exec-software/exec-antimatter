/**
 * Fences: a region that keeps itself tidy.
 *
 * Scope: universal. Pure.
 *
 * Named after the idea that started this design (Stardock's Fences): a bounded area of the
 * desktop that holds things and takes responsibility for how they sit. The tile cell already
 * reflows its contents -- adding a ninth gauge to a honeycomb reflows it rather than asking
 * where the ninth gauge goes. A fence adds the part that makes it *stay* tidy: **an order it
 * maintains**, rather than an order somebody established once and then eroded.
 *
 * ## Why a rule rather than a tidy-up button
 *
 * A button tidies, and then the next thing you add is untidy, so you press it again, and the
 * arrangement is only ever as good as how recently you pressed it. A rule means the question
 * never comes up: a fence sorted by name is sorted by name after the next thing lands in it,
 * without anybody acting.
 *
 * The cost is that a rule takes the ordering away from the person, which is why **a fence with
 * no rule is the default**: things sit where they were put. Order is something you opt into for
 * a region, having decided that this particular region is one where you would rather not think
 * about it.
 *
 * ## Why grouping produces headings and not nested fences
 *
 * Nesting is the obvious implementation and the wrong interface. A fence inside a fence has its
 * own frame, its own roll-up, its own rule, and now the person is maintaining a hierarchy they
 * never asked for. Grouping is a way of reading one region, not a way of making more of them.
 */
import { atomsOf, type Molecule } from './lattice';

export const SORTS = ['placed', 'name', 'kind', 'newest'] as const;
export type Sort = (typeof SORTS)[number];

export const SORT_SAYS: Record<Sort, string> = {
  placed: 'Where you put them.',
  name: 'By name, alphabetically.',
  kind: 'Together by what they are.',
  newest: 'Most recently added first.',
};

export interface Rule {
  sort: Sort;
  /** Headings between groups when sorting by kind. Reading aid, not structure. */
  heading?: boolean;
}

/** What a molecule is called, for sorting. Its own title, or the atom it holds. */
export function nameOf(molecule: Molecule): string {
  if (molecule.title) return molecule.title;
  const first = atomsOf(molecule)[0];
  return first ? first.atom : molecule.id;
}

/**
 * What kind of thing this is, for grouping.
 *
 * The atom's id with its last segment dropped -- but only when that still leaves two segments.
 * `lambda.chat.transcript` becomes `lambda.chat`, so the transcript and the composer group
 * together; `lambda.clock` stays whole, so the clock is its own kind rather than being filed
 * under the package name along with everything else native.
 *
 * That exception is the whole of the rule's judgement. Dropping the last segment unconditionally
 * reads `lambda.clock` as "a lambda", which is true and useless: every native atom is a lambda,
 * so grouping by it produces one group, and a grouping that never divides anything is just an
 * ordering with headings on it.
 *
 * Crude, and right far more often than it is wrong. A package's own naming is already the best
 * available statement of what belongs with what, and it costs nothing to read.
 */
export function kindOf(molecule: Molecule): string {
  const first = atomsOf(molecule)[0];
  if (!first) return 'region';
  const parts = first.atom.split('.');
  return parts.length >= 3 ? parts.slice(0, -1).join('.') : first.atom;
}

/**
 * Apply a rule.
 *
 * Returns a new array and never mutates: the order a fence displays is derived from its contents
 * rather than stored alongside them, so there is no second copy to fall out of step. `placed`
 * returns the contents untouched, which is the whole of what "no rule" means.
 */
export function arrange(contents: readonly Molecule[], rule: Rule | undefined): Molecule[] {
  if (!rule || rule.sort === 'placed') return [...contents];
  const sorted = [...contents];
  switch (rule.sort) {
    case 'name':
      sorted.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      break;
    case 'kind':
      // Within a kind, by name: a group whose members are in arrival order is only half-tidy.
      sorted.sort((a, b) => kindOf(a).localeCompare(kindOf(b)) || nameOf(a).localeCompare(nameOf(b)));
      break;
    case 'newest':
      // Later in the array means added later, which is the only record of arrival there is.
      sorted.reverse();
      break;
  }
  return sorted;
}

export interface Group {
  /** Absent for an ungrouped run. */
  heading?: string;
  contents: Molecule[];
}

/**
 * The contents as the fence should read them: arranged, and divided if it was asked to divide.
 *
 * One function rather than two, because arranging and grouping disagree if they are applied
 * separately -- grouping a list that was sorted by name would silently reorder it.
 */
export function grouped(contents: readonly Molecule[], rule: Rule | undefined): Group[] {
  const arranged = arrange(contents, rule);
  if (!rule?.heading || rule.sort !== 'kind') return [{ contents: arranged }];

  const groups: Group[] = [];
  for (const molecule of arranged) {
    const heading = kindOf(molecule);
    const last = groups[groups.length - 1];
    if (last && last.heading === heading) last.contents.push(molecule);
    else groups.push({ heading, contents: [molecule] });
  }
  return groups;
}

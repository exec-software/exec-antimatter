/**
 * One ranked search, used by every catalogue Hazmat offers.
 *
 * The Reactor searches atoms and the command palette searches commands, and they must agree about
 * what "matching" means or the surface will feel like two products. Both rank rather than filter:
 * a list that empties as you type teaches you nothing about what it holds, and a near miss should
 * still be reachable.
 *
 * Plain data, no React: a model asking "what can this surface do" gets the same ordering a person
 * sees, from the same function.
 */
export interface Searchable {
  id: string;
  title: string;
  description: string;
  category: string;
  keywords: readonly string[];
}

/**
 * Weighted by where the term was found, because a term in a title is a much better signal than
 * the same term buried in prose. A term that matches nothing scores nothing rather than
 * disqualifying the entry, so "vitals nothingmatches" still ranks the vitals atoms.
 */
export function rank<T extends Searchable>(entries: readonly T[], query: string): T[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...entries];

  const scored = entries.map((entry) => {
    const haystack = [entry.id, entry.title, entry.description, entry.category, ...entry.keywords]
      .join(' ').toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (entry.title.toLowerCase().includes(term)) score += 4;
      else if (entry.keywords.some((keyword) => keyword.toLowerCase().includes(term))) score += 3;
      else if (entry.category.toLowerCase().includes(term)) score += 2;
      else if (haystack.includes(term)) score += 1;
    }
    return { entry, score };
  });

  return scored
    .filter((candidate) => candidate.score > 0)
    .sort((first, second) => second.score - first.score || first.entry.title.localeCompare(second.entry.title))
    .map((candidate) => candidate.entry);
}

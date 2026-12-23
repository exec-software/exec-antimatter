/**
 * What the old name left behind.
 *
 * Scope: universal, briefly. This interface was called Hazmat while it was being worked out and
 * is called Lambda now, which is free for code and not free for anything already written down:
 * preferences in the browser's storage, saved arrangements, and the atom ids inside them.
 *
 * None of that is the person's problem. A rename is an implementation detail of ours, and the
 * failure it causes -- an arrangement that opens with every card replaced by "this atom is not
 * installed" -- looks exactly like data loss to the person it happens to.
 *
 * This file can be deleted once no installation holds the old names. It is one file rather than
 * five scattered fallbacks so that deleting it is a decision somebody can actually make.
 */

/** Read a preference under its current key, falling back to the one it used to have. */
export function storedUnderEitherName(key: string): string | null {
  try {
    const current = window.localStorage.getItem(key);
    if (current !== null) return current;
    const old = window.localStorage.getItem(key.replace('antimatter.lambda.', 'antimatter.hazmat.'));
    if (old !== null) {
      // Carried forward on first read, so the fallback is needed once per installation and the
      // old key stops being load-bearing immediately.
      try { window.localStorage.setItem(key, old); } catch { /* a preference is not worth throwing over */ }
    }
    return old;
  } catch {
    return null;
  }
}

/**
 * Rewrite the old ids inside a saved document.
 *
 * Deliberately a string substitution over the serialised form rather than a walk of the tree.
 * The ids appear as atom references, cell ids, lattice ids and preset ids, and a walk would have
 * to know every place an id can appear -- which is the kind of list that is complete on the day
 * it is written and wrong a month later. The strings are distinctive enough that a blunt
 * instrument is the safer one here.
 */
export function renameSaved(raw: string): string {
  return raw
    .replace(/"hazmat\./g, '"lambda.')
    .replace(/"antimatter\.hazmat\./g, '"antimatter.lambda.');
}

/**
 * Which cards have just been emplaced from the bar.
 *
 * Not part of the lattice, for the reason notices are not: the arrangement is a document
 * somebody saved, and "this one landed a moment ago" is a fact about right now. Saving it would
 * mean a card re-enacting its arrival every time the view is reopened.
 *
 * A set of ids, read once when the card first draws and forgotten shortly after, because the
 * only question anyone asks is which animation to play.
 */
const landing = new Set<string>();

export function markEmplaced(molecule: string): void {
  landing.add(molecule);
  window.setTimeout(() => landing.delete(molecule), 1000);
}

export function wasEmplaced(molecule: string): boolean {
  return landing.has(molecule);
}

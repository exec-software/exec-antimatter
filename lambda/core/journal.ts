/**
 * The journal: one stream everything writes to.
 *
 * Scope: universal. Pure -- no React, no DOM, no clock of its own.
 *
 * ## Why one stream rather than a log per subsystem
 *
 * Every part of this already keeps its own record: reloads have a ledger, permission has a
 * ledger, notices have a store, the lattice has a revision. Each is correct and each is useless
 * for the question people actually ask, which is **"what happened just before it broke?"** --
 * because the answer spans all of them. A swap landed, then an operation was refused, then a
 * card went amber, then the impulse loop woke up. Four records, four shapes, four places to
 * look, and the ordering between them lost.
 *
 * Cross-domain is the whole point. The subsystem ledgers stay, because each is the right shape
 * for its own job; they also write here, where the only thing that matters is when it happened
 * and what it was about.
 *
 * ## Why it is read by both a person and a program
 *
 * The same entries render in the developer panel and come back from the harness. Not a log file
 * with a viewer bolted on, and not a debug interface a person can see but an agent cannot --
 * that asymmetry is exactly what made the Vite failures invisible to an agent while being
 * perfectly obvious on screen. One record, two readers (LAM-0003, LAM-0007).
 *
 * ## Why fields, not sentences
 *
 * `message` is for a person skimming. `fields` is for anything filtering, counting or
 * correlating, and keeping it structured is the difference between "find the slow ones" being a
 * query and being a regular expression someone writes at 2am.
 */

export type Level = 'debug' | 'info' | 'warn' | 'error';

/** Where an entry came from. A domain, not a file: these are the parts a reader thinks in. */
export type Source =
  | 'lattice'      // operations applied to the document
  | 'permission'   // verdicts, grants, refusals
  | 'reload'       // code swapped, or failed to
  | 'attention'    // notices raised and cleared
  | 'impulse'      // the loop that runs when nobody has asked anything
  | 'atom'         // an atom's own reporting
  | 'host'         // Antimatter underneath
  | 'agent';       // something driving the harness

export interface Entry {
  /** Monotonic within a session, so two entries in the same millisecond still order. */
  seq: number;
  at: number;
  source: Source;
  level: Level;
  message: string;
  /** Structured, for anything that filters or counts. Values must survive JSON. */
  fields?: Readonly<Record<string, unknown>>;
  /**
   * What this is about, when it is about something on the page.
   *
   * The same idea as a notice's subject, and it is what makes "show me everything that touched
   * this card" answerable -- which is the question a person asks while pointing at the card.
   */
  subject?: string;
}

export interface Filter {
  sources?: readonly Source[];
  levels?: readonly Level[];
  subject?: string;
  /** Matched against the message and the stringified fields, case-insensitively. */
  text?: string;
  since?: number;
}

const ORDER: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export const atLeast = (level: Level, floor: Level): boolean => ORDER[level] >= ORDER[floor];

export function matches(entry: Entry, filter: Filter): boolean {
  if (filter.sources?.length && !filter.sources.includes(entry.source)) return false;
  if (filter.levels?.length && !filter.levels.includes(entry.level)) return false;
  if (filter.subject && entry.subject !== filter.subject) return false;
  if (filter.since !== undefined && entry.at < filter.since) return false;
  if (filter.text) {
    const needle = filter.text.toLowerCase();
    const hay = `${entry.message} ${entry.fields ? JSON.stringify(entry.fields) : ''}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  return true;
}

/**
 * A fixed-size record of what happened.
 *
 * Bounded on purpose and not configurable upward without thought: a surface that is meant to run
 * for weeks cannot keep every entry, and the honest failure is to drop the oldest rather than to
 * grow until something else fails. What is kept is the recent past, which is what the question
 * this exists for is always about.
 */
export class Journal {
  private entries: Entry[] = [];
  private next = 1;

  constructor(private readonly keep = 2000) {}

  write(entry: Omit<Entry, 'seq'>): Entry {
    const full: Entry = { ...entry, seq: this.next++ };
    this.entries.push(full);
    if (this.entries.length > this.keep) this.entries.splice(0, this.entries.length - this.keep);
    return full;
  }

  read(filter: Filter = {}): readonly Entry[] {
    return Object.keys(filter).length ? this.entries.filter((entry) => matches(entry, filter)) : this.entries;
  }

  /** How many of each level are being held, for a panel that wants to show a count. */
  tally(filter: Filter = {}): Record<Level, number> {
    const counts: Record<Level, number> = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const entry of this.read(filter)) counts[entry.level] += 1;
    return counts;
  }

  /**
   * Everything about one subject, in order.
   *
   * The question somebody asks while pointing at a card, and the reason entries carry a subject
   * at all.
   */
  about(subject: string): readonly Entry[] {
    return this.entries.filter((entry) => entry.subject === subject);
  }

  forget(): void {
    this.entries = [];
  }

  get held(): number { return this.entries.length; }
}

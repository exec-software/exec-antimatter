/**
 * Saying that something needs looking at.
 *
 * Scope: universal. On Anomalous the system runs below the applications and knows things the
 * person does not: a scan found something, a build broke, a long job finished, a process is
 * behaving oddly. It needs a way to say so that is part of the interface rather than bolted onto
 * the side of it -- and "part of the interface" here means *the card itself changes*, because the
 * card is the thing the person already associates with the work.
 *
 * One mechanism, two presentations, which is the compression principle from LAM-0003 rather than
 * a saving of effort:
 *
 *   - A notice **about something on the page** belongs on that thing. A virus scan going amber
 *     should turn the scanner's own card amber; nothing is learned by putting it in a corner and
 *     making the person work out which card it meant.
 *   - A notice about **nothing in particular** -- or about something not currently on the page --
 *     has nowhere to live, so it goes to a corner and waits.
 *
 * The same notice can become either as the page changes, which is why this is one type and not
 * two systems that happen to look alike.
 *
 * Pure: no React, no DOM, no timers. Antimatter Next has to be able to read this, and a model
 * deciding whether something is worth saying should not have to reason about a toast.
 */

/**
 * How loud.
 *
 * Three, and deliberately not five. Every system that offers five ends up using two of them,
 * because nobody can hold the difference between "warning" and "severe" in their head while
 * writing the call. The question a caller can actually answer is: can this wait?
 */
export type Level =
  /** Nothing wrong. The absence of a notice, named so it can be set back. */
  | 'calm'
  /** Worth knowing, can wait. Amber. The person will see it when they look. */
  | 'notice'
  /** Needs somebody now. Red. May interrupt what is on screen. */
  | 'alert';

/**
 * What a notice may do beyond colouring its card.
 *
 * Escalation is separate from level on purpose. "How bad is it" and "how hard should it fight for
 * attention" are different questions, and tying them together is how everything important ends up
 * stealing focus -- and then how people learn to ignore the important things.
 */
export type Escalation =
  /** Colour the card. The default, and nearly always right. */
  | 'quiet'
  /** Colour it and pulse, so it is found on a page of many cards without being read. */
  | 'flash'
  /** Put it full screen. For things that genuinely cannot wait, which is very few things. */
  | 'stage';

export interface Notice {
  /** Stable per condition, not per occurrence: the same thing recurring is one notice. */
  key: string;
  level: Exclude<Level, 'calm'>;
  /** One line, in the language a person reads. Also what an agent reads back. */
  message: string;
  /**
   * The molecule this is about, when it is about one.
   *
   * Absent means the notice has nowhere on the page to live and should be shown in a corner.
   * Present but not on the page means the same, which is checked at render rather than here --
   * this type stays pure and the surface knows what it is currently showing.
   */
  subject?: string;
  escalate?: Escalation;
  at: number;
  /** When it should disappear on its own. Absent means it stays until something clears it. */
  until?: number;
}

/** The loudest level among notices for one subject, which is what the card shows. */
export function levelFor(notices: readonly Notice[], subject: string, now: number): Level {
  let found: Level = 'calm';
  for (const notice of notices) {
    if (notice.subject !== subject) continue;
    if (notice.until !== undefined && notice.until <= now) continue;
    if (notice.level === 'alert') return 'alert';
    found = 'notice';
  }
  return found;
}

/** Whether anything for this subject asked to pulse. */
export function flashingFor(notices: readonly Notice[], subject: string, now: number): boolean {
  return notices.some((notice) => notice.subject === subject
    && notice.escalate === 'flash'
    && (notice.until === undefined || notice.until > now));
}

/**
 * The notices with nowhere to live, which are the ones a corner has to show.
 *
 * `present` is what is on the page right now. A notice about a card that has been closed is not
 * discarded -- it is promoted to a toast, because the condition did not stop being true just
 * because somebody tidied their desktop.
 */
export function homeless(
  notices: readonly Notice[],
  present: ReadonlySet<string>,
  now: number,
): Notice[] {
  return notices.filter((notice) => (notice.until === undefined || notice.until > now)
    && (notice.subject === undefined || !present.has(notice.subject)));
}

/** Drop what has expired. Called on a clock; pure so it can be tested without one. */
export function live(notices: readonly Notice[], now: number): Notice[] {
  return notices.filter((notice) => notice.until === undefined || notice.until > now);
}

/**
 * Add or replace by key.
 *
 * Replacing rather than appending is what makes a repeating condition one line instead of a
 * hundred. A producer that mints a fresh key per occurrence gets a hundred, and will have
 * reinvented the log it was trying to avoid.
 */
export function raise(notices: readonly Notice[], notice: Notice): Notice[] {
  return [...notices.filter((one) => one.key !== notice.key), notice];
}

export function clear(notices: readonly Notice[], key: string): Notice[] {
  return notices.filter((one) => one.key !== key);
}

/** Everything said about one subject, so a card can explain itself when asked. */
export function about(notices: readonly Notice[], subject: string, now: number): Notice[] {
  return notices.filter((notice) => notice.subject === subject
    && (notice.until === undefined || notice.until > now));
}

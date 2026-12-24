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
  | 'stage'
  /**
   * Set full screen aside and show the desktop, then go back.
   *
   * The opposite of `stage` and the more useful of the two, because of where the work actually
   * is. An agent reporting on something long-running has its cards on the desktop; the person is
   * full screen in something else; something flags. `stage` would put *the notice's card* over
   * everything, which answers the wrong question -- what the person needs to see is the desktop
   * they already had, with the reports on it in the context they were built in.
   *
   * It is a round trip, not a change of place. The surface comes back by itself, so this is a
   * glance the agent asks for on the person's behalf rather than a move it makes for them: they
   * are returned to what they were doing when they acknowledge it, or when `until` runs out.
   * See `ui/homecoming`.
   *
   * This is the loudest thing a program can ask for and the one to be most sceptical of. It
   * interrupts, and `act` in the permission model is exactly the question of whether this actor
   * may do that unattended -- see `sdk/permission.ts`.
   */
  | 'recall';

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

/**
 * Which escalations take the person's attention rather than merely colouring something.
 *
 * `quiet` and `flash` act on a card that is already on the page: they change how it looks and
 * leave the person where they are. `stage` and `recall` move the view, which is a different kind
 * of act and the one the permission model has a word for -- see `interrupt` in `core/policy`.
 */
export function interrupts(escalate: Escalation | undefined): boolean {
  return escalate === 'stage' || escalate === 'recall';
}

/**
 * The same notice, turned down to what it may do.
 *
 * Used when an actor asked for an escalation it is not permitted: the notice still arrives, still
 * colours its card, still counts in the bell and still goes in the journal. Only the part that
 * would have moved the view is dropped.
 *
 * Turned down rather than refused, deliberately. A refusal would mean a program that asked for
 * too much says nothing at all, and the thing it was trying to report is usually not the thing
 * that was wrong about the request. `flash` rather than `quiet` because something that judged
 * itself worth an interruption is at least worth finding on a crowded page.
 */
export function subdued(notice: Notice): Notice {
  return interrupts(notice.escalate) ? { ...notice, escalate: 'flash' } : notice;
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
 * The notice asking for the desktop, if one is.
 *
 * The first rather than all of them, because what it asks for cannot be done twice: the surface
 * is either set aside or it is not. A second notice arriving while the desktop is already showing
 * has already got what it wanted.
 *
 * Pure and separate from the acting on it, so what counts as "asking" can be tested without a
 * surface, a timer or a stage.
 */
export function recalling(notices: readonly Notice[], now: number): Notice | undefined {
  return notices.find((notice) => notice.escalate === 'recall'
    && (notice.until === undefined || notice.until > now));
}

/**
 * The notice asking to be put full screen, if one is.
 *
 * The counterpart to `recalling`, and read the same way.
 */
export function staging(notices: readonly Notice[], now: number): Notice | undefined {
  return notices.find((notice) => notice.escalate === 'stage'
    && notice.subject !== undefined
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

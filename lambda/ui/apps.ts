/**
 * What the bar's keys actually are.
 *
 * Scope: universal. Each key along the right of the bar is an application entry in the sense
 * LAM-0011 means it: a dynamic unit, not a button that opens a window. The same entry answers
 * two gestures, and the answers are different on purpose.
 *
 * - **Click it.** It arrives on the surface. Where depends on where you are, which is the whole
 *   point: with an application full screen it lands *over* it as a card you can move, because
 *   taking the screen away to show you a terminal is the behaviour being replaced. In free mode
 *   it is emplaced into the page itself, because that is where your work already is.
 * - **Drag it.** It is always a floating card, wherever you let go. A drag is a statement about
 *   placement, and overriding it with a rule about the current mode would make the gesture mean
 *   two things.
 *
 * An entry naming more than one atom becomes one molecule, not several cards. It is one thing
 * with several parts; arriving as three cards would be the kit argument misapplied -- a kit is
 * pieces you *may* take apart, not pieces you are handed loose.
 *
 * The chords are unchanged and still summon the overlay form. A thing you want for four seconds
 * and a thing you want beside your work are different wants, and the surface now has a gesture
 * for each.
 */

/** The payload a drag from the bar carries. Distinct from a plain atom drag, which docks. */
export const APP_MIME = 'application/x-lambda-app';

export interface BarApp {
  id: string;
  title: string;
  /** One atom, or several that become one molecule. */
  atoms: readonly string[];
}

export const BAR_APPS: Readonly<Record<string, BarApp>> = {
  palette: { id: 'palette', title: 'Commands', atoms: ['lambda.palette'] },
  views: { id: 'views', title: 'Arrangements', atoms: ['lambda.views'] },
  launcher: { id: 'launcher', title: 'Installed', atoms: ['lambda.launcher'] },
  settings: { id: 'settings', title: 'Settings', atoms: ['lambda.settings'] },
  notifications: { id: 'notifications', title: 'Notifications', atoms: ['lambda.notifications'] },
};

export function appFor(id: string): BarApp | undefined {
  return BAR_APPS[id];
}

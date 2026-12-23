/**
 * Pin a summoned screen onto the desktop.
 *
 * Components only -- see LAM-0006.
 *
 * The palette, the launcher, the arrangements and Settings all have a card form. Until this they
 * could only be reached through the launcher, by somebody who already knew they existed -- which
 * is no way to find out that they do. The pin is where a person would look: the thing is open,
 * they want to keep it, so they say so where it is.
 *
 * It says "pinned" rather than disappearing once one is on the surface. A control that vanishes
 * when used leaves you wondering whether you did the thing, and the answer -- yes, and it is over
 * there -- is worth a word.
 */
import { useSyncExternalStore } from 'react';
import { shellControls, shellRevision, subscribeShell } from './shell';

export function Pin({ atom, what }: { atom: string; what: string }) {
  useSyncExternalStore(subscribeShell, shellRevision, shellRevision);
  const shell = shellControls();
  if (!shell) return null;
  const already = shell.pinned(atom);
  return (
    <button
      type="button"
      disabled={already}
      onClick={() => shell.pin(atom)}
      title={already
        ? `${what} is already on the desktop`
        : `Keep ${what} on the desktop as a card, instead of opening it each time`}
      className="shrink-0 text-[10px] uppercase transition-colors"
      style={{
        letterSpacing: '0.12em',
        color: already ? 'rgb(var(--lam-ink) / 0.3)' : 'rgb(var(--lam-ink) / 0.55)',
      }}
    >
      {already ? 'pinned' : 'pin to desktop'}
    </button>
  );
}

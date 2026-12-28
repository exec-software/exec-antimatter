/**
 * The overlays, as cards.
 *
 * Components only -- see LAM-0006.
 *
 * ## Why these exist
 *
 * The palette, the arrangements overview, the launcher and Settings are summoned things: they
 * cover the surface, you use one, it goes away. That is right for a thing you want occasionally
 * and wrong for a thing you are working from. Somebody building an arrangement wants the
 * launcher open beside the desktop, not reopened thirty times.
 *
 * So each is also an atom. Same body in both homes, following the bar (LAM-0009): the overlay
 * supplies the backdrop and the dismissal, the card supplies a frame you can move, and the body
 * does not know or care which one it is in.
 *
 * ## What differs between the homes
 *
 * One thing: what happens after you choose. An overlay closes -- you summoned it for one answer
 * and you got it. A card stays, clears itself, and waits for the next, because a palette that
 * vanished after every command would be a worse overlay rather than a card.
 *
 * ## Why they read the shell rather than take props
 *
 * An atom is rendered by the registry, which knows nothing about the shell and should not. The
 * shell publishes the few things only it can do, and these read them -- see `shell.ts`.
 */
import { useMemo, useSyncExternalStore } from 'react';
import type { CommandContext } from '../core/commands';
import { useLatticeStore } from './lattice-state';
import { Launcher } from './Launcher';
import { PaletteBody } from './Palette';
import { Settings } from './Settings';
import { Views } from './Views';
import { shellControls, shellRevision, subscribeShell } from './shell';

/** Said once, where a card needs a surface behind it and has not got one. */
function Adrift({ what }: { what: string }) {
  return <div className="px-3 py-2 text-[10px] lam-dim">The {what} needs a surface to act on.</div>;
}

export function PaletteCard() {
  useSyncExternalStore(subscribeShell, shellRevision, shellRevision);
  const shell = shellControls();
  const { lattice, canUndo, canRedo, views } = useLatticeStore();

  /*
    Built here rather than published, because it is derived: everything in it already lives in
    the lattice store or the shell handle, and a second copy would be a second answer to the same
    question, free to disagree.
  */
  const context = useMemo<CommandContext>(() => ({
    lattice,
    selected: shell?.selected ?? null,
    canUndo,
    canRedo,
    staged: lattice.stage?.molecules ?? [],
    arrangements: views.length,
  }), [lattice, shell?.selected, canUndo, canRedo, views.length]);

  if (!shell) return <Adrift what="palette" />;
  return (
    <PaletteBody
      context={context}
      onCommand={shell.runCommand}
      onPlaceAtom={shell.placeAtom}
      /*
        Nothing. The card is already where it was and already showing what it shows -- the only
        thing a pinned palette owes you after a command is to be ready for the next one, and
        PaletteBody clears its own query.
      */
      onDone={() => {}}
      /*
        A card does not steal the caret on mount. An overlay may: you pressed a chord and are
        already typing. A card appears because you placed it, perhaps minutes ago, and a card
        that grabs the keyboard when a saved arrangement opens is a card that eats the first
        thing you type somewhere else.
      */
      autoFocus={false}
    />
  );
}

/**
 * The launcher, kept open.
 *
 * The one the user described as an NPM search: you want it beside the desktop while you build,
 * not summoned thirty times. Pieces land in the selected region if there is one, exactly as the
 * overlay does -- a piece should arrive where you were looking.
 */
export function LauncherCard() {
  useSyncExternalStore(subscribeShell, shellRevision, shellRevision);
  const shell = shellControls();
  if (!shell) return <Adrift what="launcher" />;
  return <Launcher open onClose={() => {}} onPlaceAtom={shell.placeAtom} focused={shell.card} home="card" />;
}

/**
 * The arrangements, on a shelf.
 *
 * As an overlay it is an album you flick through and leave. As a card it stays, and switching
 * does not dismiss it -- which is the point, because comparing two arrangements means going back
 * and forth rather than committing to one.
 *
 * It needs no shell: saving, renaming and opening an arrangement are all lattice-store work, and
 * the store is available anywhere the surface renders.
 */
export function ViewsCard() {
  return <Views open onClose={() => {}} home="card" />;
}

/**
 * Settings, beside what it changes.
 *
 * The reason to want this one as a card is that almost every setting here is judged by looking
 * at the surface while you change it -- the theme, the motion, whether cards snap. As an overlay
 * you change a thing, close, look, and go back; as a card you change it and see it.
 */
export function SettingsCard() {
  useSyncExternalStore(subscribeShell, shellRevision, shellRevision);
  const shell = shellControls();
  if (!shell) return <Adrift what="settings" />;
  return (
    <Settings
      open
      home="card"
      onClose={() => {}}
      theme={shell.theme}
      onTheme={shell.toggleTheme}
      motion={shell.motion}
      onMotion={shell.setMotion}
      snapMode={shell.snapMode}
      onSnapMode={shell.setSnapMode}
      developer={shell.developer}
      onDeveloper={shell.setDeveloper}
      keymap={shell.keymap}
      onKeymap={shell.setKeymap}
      onLegacy={shell.toLegacy}
    />
  );
}

/**
 * Settings, inlaid in the desktop.
 *
 * Scope: universal. Not a dialog, not a pane, not somewhere you navigate to. It occupies the page
 * area flush with the surface, with no border and no shadow, and the desktop stays visible
 * through and around it -- because the settings are about *that*, and a thing you are changing
 * should be visible while you change it.
 *
 * An earlier draft put this in a pane docked to an edge (LAM-0005, kept there as a withdrawn
 * idea). A side pane is a window that has agreed to stay still: it has an edge, it takes room the
 * rest of the surface must give up, and it has a show-and-hide state, which is the whole of a
 * window except for being draggable. The desktop is the home. It shows you its own controls.
 */
import { useSyncExternalStore, useEffect, type ReactNode } from 'react';
import { PRESETS } from '../core/presets';
import { BackgroundSettings } from './BackgroundSettings';
import { forgetStoredLattice, useLatticeStore } from './lattice-state';
import { shellControls, shellRevision, subscribeShell } from './shell';
import { Keys } from './Keys';
import { Pin } from './Pin';
import { DEFAULT_KEYS, type Keymap } from '../core/keys';
import { CloseIcon } from './icons';
import { MOTION_MODES, type MotionMode } from './motion';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-9">
      <h2
        className="mb-2 text-[10px] uppercase lam-dim"
        style={{ letterSpacing: '0.2em' }}
      >
        {title}
      </h2>
      <div className="text-[12px]">{children}</div>
    </section>
  );
}

function Choice({ title, hint, onClick }: { title: string; hint?: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="block w-full border-0 py-1.5 text-left hover:text-[rgb(var(--lam-accent))]"
    >
      <span className="lam-ink">{title}</span>
      {hint && <span className="block text-[11px] leading-snug lam-dim">{hint}</span>}
    </button>
  );
}

export function Settings({
  open, onClose, theme, onTheme, motion, onMotion, snapMode, onSnapMode, onLegacy,
  developer, onDeveloper, keymap, onKeymap, home = 'overlay',
}: {
  open: boolean;
  onClose(): void;
  theme: string;
  onTheme(): void;
  motion: MotionMode;
  onMotion(next: MotionMode): void;
  snapMode: boolean;
  onSnapMode(next: boolean): void;
  onLegacy(): void;
  developer: boolean;
  onDeveloper(next: boolean): void;
  keymap: Keymap;
  onKeymap(next: Keymap): void;
  /**
   * As an overlay this is a place you go, read down, and leave. As a card it sits beside the
   * thing you are changing -- which is the whole reason to want it, because almost every setting
   * here is one you judge by looking at the surface while you change it.
   */
  home?: 'overlay' | 'card';
}) {
  const { lattice, replace } = useLatticeStore();
  /*
    Read from the shell rather than passed in, because Settings is also a card and a card is not
    handed props. Same reason the rest of these came through the shell handle.
  */
  useSyncExternalStore(subscribeShell, shellRevision, shellRevision);
  const shell = shellControls();
  const panes = shell?.panes ?? false;
  const setPanes = (next: boolean) => shell?.setPanes(next);

  const overlay = home === 'overlay';

  useEffect(() => {
    if (!open || !overlay) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, overlay, onClose]);

  if (overlay && !open) return null;

  return (
    <div
      className={overlay ? 'absolute inset-0 z-[80] overflow-auto' : 'h-full w-full overflow-auto'}
      // Laid into the surface: the desktop's own colour, let through enough to still be read.
      // Per LAM-0002 the opacity means something -- it is how far back the page has gone, not a
      // texture. Supervision, not decoration.
      style={overlay
        ? { background: 'rgb(var(--lam-field) / 0.93)', backdropFilter: 'blur(3px)' }
        : undefined}
      role="region"
      aria-label="Settings"
    >
      <div className={overlay ? 'mx-auto w-full max-w-[640px] px-8 py-10' : 'w-full px-4 py-4'}>
        <header className={overlay ? 'mb-10 flex items-baseline gap-3' : 'mb-5 flex items-baseline gap-2'}>
          <h1 className="lam-display" style={{ letterSpacing: '0.12em', fontSize: overlay ? 26 : 15 }}>SETTINGS</h1>
          <span className="lam-dim text-[11px]">{lattice.name}</span>
          <span className="ml-auto" />
          {overlay && <Pin atom="lambda.settings" what="Settings" />}
          {/* A card closes by its own frame; a second close that did nothing would be worse than none. */}
          {overlay && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              title="Close settings (esc)"
              className="lam-dim hover:text-[rgb(var(--lam-accent))]"
            >
              <CloseIcon />
            </button>
          )}
        </header>

        <Section title="Background">
          <BackgroundSettings />
        </Section>

        <Section title="Theme">
          <Choice
            title={theme === 'dark' ? 'Dark' : 'Light'}
            hint="The whole surface, and everything on it."
            onClick={onTheme}
          />
          <Choice
            title={motion === 'alive' ? 'Motion' : 'Motion held still'}
            hint={motion === 'alive'
              ? 'Cards settle into place rather than jumping, so a change you did not make is still a change you can see.'
              : 'Nothing moves except where it has to. The system setting for reduced motion is honoured either way.'}
            onClick={() => onMotion(MOTION_MODES[(MOTION_MODES.indexOf(motion) + 1) % MOTION_MODES.length])}
          />
        </Section>

        {/*
          The exception to how the bar's keys arrive. See `apps.ts`: clicking one normally
          brings it onto the page -- over a full-screen application, or emplaced into the page
          in free mode -- and this is for somebody who thinks of these as a drawer.
        */}
        <Section title="The bar's keys">
          <Choice
            title={panes ? 'They open in a pane' : 'They come onto the page'}
            hint={panes
              ? 'A drawer down the right, which takes its space from the edge and leaves when you are done.'
              : 'Over a full-screen application, or emplaced into the page when there is not one. Dragging one always makes a floating card.'}
            onClick={() => setPanes(!panes)}
          />
        </Section>

        <Section title="Dragging">
          <Choice
            title={snapMode ? 'Snap is on' : 'Snap is off'}
            hint={snapMode
              ? 'Cards join when dragged together, and regions divide at an edge.'
              : 'Cards stay exactly where you drop them.'}
            onClick={() => onSnapMode(!snapMode)}
          />
        </Section>

        <Section title="Start from">
          {PRESETS.map((preset) => (
            <Choice
              key={preset.id}
              title={preset.name}
              hint={preset.description}
              onClick={() => { replace(preset.build()); onClose(); }}
            />
          ))}
          <Choice
            title="Forget this arrangement"
            hint="Starts again from a blank page. The others you saved are kept."
            onClick={() => { forgetStoredLattice(); window.location.reload(); }}
          />
        </Section>

        <Section title="Keys">
          <Keys
            keymap={keymap}
            onChange={onKeymap}
            onReset={() => onKeymap(DEFAULT_KEYS)}
          />
        </Section>

        <Section title="Interface">
          <Choice
            title={developer ? 'Developer mode is on' : 'Developer mode'}
            hint={developer
              ? 'The instruments are in the bar: the journal, permission decisions, what code has been replaced, and the live document.'
              : 'Adds the instruments to the bar. Everything they show is already being recorded — this only decides whether the surface offers you a way to look.'}
            onClick={() => onDeveloper(!developer)}
          />
          <Choice
            title="Return to the current interface"
            hint="Reloads. Lambda stays available in Settings."
            onClick={onLegacy}
          />
        </Section>
      </div>
    </div>
  );
}

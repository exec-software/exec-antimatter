/**
 * Doom, as a card.
 *
 * Scope: universal in what it proves, application in what it is. It is an easter egg here, and it
 * was built first on purpose: it is the only thing in Antimatter that behaves like the hard case
 * Anomalous has to handle. A sandboxed WebAssembly engine in an opaque-origin iframe cannot be
 * styled, cannot be asked to match a theme, needs a rectangle it owns, wants the keyboard, has an
 * aspect ratio it will not compromise on, and must be told before it is destroyed so it can save.
 * That is a render handle in every way that matters.
 *
 * The game logic is not here. `useDoomGame` holds it, the existing panel holds it too, and both
 * run the same session code -- the save handshake is intricate and covered by tests, and a second
 * copy would be a second thing to get wrong.
 */
import { useDoomGame } from '../../../renderer/src/plugins/doom/session';
import { DOOM_FRAME_HTML } from '../../../renderer/src/plugins/doom/frame';
import { Buffer } from '../Buffer';
import { registerAtom } from '../registry';

/** Doom renders 320x200 at a 4:3 display aspect, and has done since 1993. */
const DOOM_ASPECT = 4 / 3;

function Action({ onClick, disabled, children }: {
  onClick(): void; disabled?: boolean; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="lam-dim hover:text-[rgb(var(--lam-accent))] disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function DoomCard() {
  const { wad, setWad, launch, pending, running, error, saved, frame, start, exit, command, chooseWad }
    = useDoomGame();

  const controls = launch
    ? (
      <>
        <Action disabled={!running} onClick={() => command('pause')}>pause</Action>
        <Action disabled={!running} onClick={() => command('save-menu')}>save</Action>
        <Action disabled={!running} onClick={() => command('load-menu')}>load</Action>
        <Action disabled={pending} onClick={() => void exit()}>exit</Action>
      </>
    )
    : (
      <>
        <Action disabled={pending} onClick={() => void chooseWad()}>choose iwad</Action>
        {wad && <Action onClick={() => setWad(null)}>use freedoom</Action>}
      </>
    );

  return (
    <Buffer
      label={launch ? (wad?.name ?? 'Freedoom: Phase 2') : 'Doom'}
      aspect={launch ? DOOM_ASPECT : undefined}
      controls={controls}
      status={
        <>
          {launch && running && <span>arrows move &middot; ctrl fire &middot; space use &middot; f2 save &middot; f3 load</span>}
          {pending && <span role="status">starting&hellip;</span>}
          {saved && <span role="status">{saved}</span>}
          {error && <span role="alert" style={{ color: 'rgb(var(--lam-accent))' }}>{error}</span>}
        </>
      }
    >
      {launch
        ? (
          <iframe
            ref={frame}
            key={launch.channel}
            title="Doom"
            sandbox="allow-scripts allow-pointer-lock"
            allow="fullscreen; autoplay"
            allowFullScreen
            srcDoc={DOOM_FRAME_HTML}
            className="h-full w-full border-0"
            style={{ background: '#000' }}
          />
        )
        : (
          <button
            type="button"
            disabled={pending}
            onClick={() => void start()}
            className="flex h-full w-full flex-col items-center justify-center gap-3"
          >
            <span className="lam-display text-[28px]" style={{ letterSpacing: '0.22em' }}>
              {pending ? 'LOADING' : 'PLAY'}
            </span>
            <span className="max-w-[46ch] text-center text-[11px] leading-relaxed lam-dim">
              {wad?.name ?? 'Freedoom: Phase 2'}. Saved games stay on this computer.
            </span>
          </button>
        )}
    </Buffer>
  );
}

export function registerDoomAtom(): void {
  registerAtom({
    id: 'lambda.doom',
    title: 'Doom',
    description: 'A game in a card. The first thing here to host a buffer it does not control.',
    category: 'Media',
    keywords: ['doom', 'game', 'buffer', 'freedoom', 'easter egg', 'play'],
    origin: 'native',
    // Nothing to configure: a game is a game. The props a buffer card wants are the host's, not
    // the player's -- which size it gets and whether it is full screen, both of which are the
    // card's business rather than the atom's.
    accepts: {},
    repeatable: false,
    supersedes: ['doom'],
    size: { width: 0.42, height: 0.42, minPixels: { width: 320, height: 260 } },
  }, () => <DoomCard />);
}

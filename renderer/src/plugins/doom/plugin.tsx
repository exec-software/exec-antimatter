import { Gamepad2, Pause, Play, RotateCcw } from 'lucide-react';
import { registerPlugin } from '../registry';
import { DOOM_FRAME_HTML } from './frame';
import { useDoomGame } from './session';

export function DoomPanel() {
  const {
    wad, setWad, launch, pending, running, error, saved, frame,
    start, exit, command, chooseWad,
  } = useDoomGame();
  return <section className="flex h-full min-h-0 flex-col bg-surface text-ink" aria-label="Doom">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line p-2 text-xs">
      {!launch ? <><button type="button" disabled={pending} onClick={() => void start()} className="flex items-center gap-1 rounded bg-primary px-2 py-1 text-on-primary"><Play size={12} />Play</button>
        <button type="button" disabled={pending} className="rounded border border-line px-2 py-1" onClick={() => void chooseWad()}>Choose IWAD</button>
        {wad && <button type="button" onClick={() => setWad(null)} className="text-ink-2">Use Freedoom</button>}</>
        : <><button type="button" disabled={!running} onClick={() => command('pause')} className="flex items-center gap-1 rounded border border-line px-2 py-1"><Pause size={12} />Pause / resume</button>
          <button type="button" disabled={!running} onClick={() => command('save-menu')} className="rounded border border-line px-2 py-1">Save</button>
          <button type="button" disabled={!running} onClick={() => command('load-menu')} className="rounded border border-line px-2 py-1">Load</button>
          <button type="button" disabled={pending} onClick={() => void exit()} className="ml-auto flex items-center gap-1 text-ink-2"><RotateCcw size={12} />Exit game</button></>}
    </div>
    {launch ? <iframe ref={frame} key={launch.channel} title="Doom game" sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; autoplay" allowFullScreen srcDoc={DOOM_FRAME_HTML} className="min-h-0 flex-1 border-0" />
      : <div className="flex flex-1 flex-col items-center justify-center gap-3 p-5 text-center"><Gamepad2 size={36} className="text-primary" /><p className="text-sm">{wad?.name ?? 'Freedoom: Phase 2'}</p><p className="max-w-sm text-xs leading-5 text-ink-2">Play while your agent works. Use the bundled Freedoom game or choose your own Doom IWAD.</p></div>}
    <div className="shrink-0 border-t border-line p-2 text-[11px] text-ink-2"><p>Arrows: move · Ctrl: fire · Space: use · F2: save · F3: load</p><p>Saved games are kept on this computer. Save before closing the panel.</p>
      {pending && <p role="status">Starting game…</p>}{saved && <p role="status">{saved}</p>}{error && <p role="alert" className="text-danger">{error}</p>}
      {!launch && <p className="mt-1">Chocolate Doom (GPL-2.0-or-later) · Freedoom (BSD-3-Clause). Source and notices are included with the application.</p>}
    </div>
  </section>;
}
export const doomPlugin = registerPlugin({ id: 'doom', name: 'Doom', version: '1.0.0', description: 'Doom easter egg', toolWindows: [{ id: 'doom', title: 'Doom', icon: Gamepad2, anchor: 'right', defaultSize: 640, floatSize: { width: 720, height: 600 }, render: () => <DoomPanel /> }] });

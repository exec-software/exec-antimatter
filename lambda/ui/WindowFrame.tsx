/**
 * The window, on a desktop that still has windows.
 *
 * Antimatter runs inside somebody's Linux, Windows or macOS session, so when it draws its own
 * frame the new surface has to be draggable and closable like any other application. On Anomalous
 * none of this exists: there is no frame to draw, because the surface is not in a window, it is
 * the window. So this is deliberately a thin seam -- one hook, one group of controls -- and the
 * rest of Lambda never learns that a window was involved.
 *
 * The controls live in the bar rather than in a title bar of their own. A title bar above the bar
 * would be two bars, and the whole argument of this interface is that there is one surface.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import type {
  DesktopPreferencesAPI, DesktopWindowState, WindowAction,
} from '../../src/api/desktopPreferences';
import { AboveIcon, CloseIcon, MaximiseIcon, MinimiseIcon, RestoreIcon } from './icons';

/** Marks a region of the bar as somewhere a drag moves the window, or as somewhere it does not. */
export const dragRegion = { WebkitAppRegion: 'drag' } as CSSProperties;
export const noDragRegion = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export function useWindowFrame() {
  const [state, setState] = useState<DesktopWindowState | null>(null);
  const api = (window.electronAPI as unknown as { desktop?: DesktopPreferencesAPI }).desktop;

  useEffect(() => {
    let alive = true;
    const stop = api?.onWindowState((next) => { if (alive) setState(next); });
    void api?.windowState().then((next) => { if (alive) setState(next); }).catch(() => {});
    return () => { alive = false; stop?.(); };
  }, [api]);

  const action = async (name: WindowAction) => {
    try { if (api) setState(await api.windowAction(name)); } catch { /* the window survives */ }
  };

  // No desktop API at all is the Anomalous case, and the right answer there is no frame.
  return { state, action, custom: !!state?.customChrome };
}

export function WindowKeys({ state, action, Key }: {
  state: DesktopWindowState;
  action(name: WindowAction): void;
  Key: (props: {
    onClick(): void; title: string; active?: boolean; children: React.ReactNode;
  }) => JSX.Element;
}) {
  return (
    <span className="flex items-center" style={noDragRegion}>
      <Key
        onClick={() => action('toggle-always-on-top')}
        title="Keep this window above others"
        active={state.alwaysOnTop}
      >
        <AboveIcon />
      </Key>
      <Key onClick={() => action('minimize')} title="Minimise"><MinimiseIcon /></Key>
      <Key
        onClick={() => action('toggle-maximize')}
        title={state.maximized ? 'Restore' : 'Maximise'}
      >
        {state.maximized ? <RestoreIcon /> : <MaximiseIcon />}
      </Key>
      <Key onClick={() => action('close')} title="Close"><CloseIcon /></Key>
    </span>
  );
}

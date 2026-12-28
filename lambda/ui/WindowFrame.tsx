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
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type {
  DesktopPreferencesAPI, DesktopWindowState, WindowAction,
} from '../../src/api/desktopPreferences';
import { AboveIcon, CloseIcon, MaximiseIcon, MinimiseIcon, RestoreIcon } from './icons';

/** Keep bar controls interactive beside the window's native drag region. */
export const noDragRegion = { WebkitAppRegion: 'no-drag' } as CSSProperties;

export function useWindowFrame() {
  const [state, setState] = useState<DesktopWindowState | null>(null);
  const api: DesktopPreferencesAPI | undefined = window.electronAPI?.desktop;

  useEffect(() => {
    let alive = true;
    let updated = false;
    const stop = api?.onWindowState((next) => {
      updated = true;
      if (alive) setState(next);
    });
    void api?.windowState().then((next) => { if (alive && !updated) setState(next); }).catch(() => {});
    return () => { alive = false; stop?.(); };
  }, [api]);

  const action = async (name: WindowAction) => {
    try { if (api) setState(await api.windowAction(name)); } catch { /* the window survives */ }
  };

  // No desktop API at all is the Anomalous case, and the right answer there is no frame.
  return { state, action, custom: !!state?.customChrome };
}

/** The operating system takes the gesture before the renderer receives pointer events. */
export function WindowGrip({ children }: { children?: ReactNode }) {
  return (
    <div className="lam-window-drag lam-window-grip">
      <span aria-hidden="true" className="lam-window-grip-mark" />
      {children}
    </div>
  );
}

export function WindowKeys({ state, action, Key }: {
  state: DesktopWindowState;
  action(name: WindowAction): void;
  Key: (props: {
    onClick(): void; title: string; active?: boolean; children: ReactNode;
  }) => JSX.Element;
}) {
  return (
    <span role="group" aria-label="Window controls" className="lam-window-keys flex shrink-0 items-center" style={noDragRegion}>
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

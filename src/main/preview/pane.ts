import { shell, WebContentsView, type BrowserWindow, type Rectangle } from 'electron';
import { isAllowedExternalUrl } from '../externalLinks';

/**
 * The live web page in the Preview pane.
 *
 * A page has to be rendered by a real browser engine, and the renderer cannot host one: an
 * iframe would be blocked by every site that sets frame-ancestors, and a `<webview>` tag costs
 * turning `webviewTag` on for the whole window. So the page is its own `WebContentsView`, owned
 * by the main process, laid over the area the renderer says the pane occupies.
 *
 * It is one view, reused. Previewing a second page navigates the first rather than accumulating
 * browser processes behind a panel nobody has open.
 *
 * Nothing of Antimatter is reachable from inside it. No preload, no node integration, an isolated
 * context, its own session partition, and navigation is confined to http and https — a page that
 * tries to open a window, or to walk to a file:// URL, gets nowhere.
 */

let view: WebContentsView | null = null;
let attachedTo: BrowserWindow | null = null;
let current = '';

export interface PaneState {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  /** Set when the page itself failed, rather than when there is no page. */
  error: string | null;
}

type Listener = (state: PaneState) => void;
let listener: Listener | null = null;

export const onChange = (next: Listener | null): void => {
  listener = next;
};

const state = (loading: boolean, error: string | null = null): PaneState => ({
  url: current,
  title: view?.webContents.getTitle() ?? '',
  loading,
  canGoBack: view?.webContents.navigationHistory.canGoBack() ?? false,
  error,
});

const announce = (loading: boolean, error: string | null = null): void => listener?.(state(loading, error));

function build(window: BrowserWindow): WebContentsView {
  const created = new WebContentsView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      // Its own jar. A page previewed here never sees a cookie or a login from anywhere else in
      // the app, and never leaves one behind for the next page either.
      partition: 'preview',
    },
  });

  created.setBackgroundColor('#141414');
  // A link that wants a new window is opened in the real browser, where the user has their
  // bookmarks and their password manager — not in a panel with no address bar.
  created.webContents.setWindowOpenHandler((details) => {
    if (isAllowedExternalUrl(details.url)) {
      void shell.openExternal(details.url).catch((error) => console.error('[preview] external open failed:', error));
    }
    return { action: 'deny' };
  });
  created.webContents.on('will-navigate', (event, url) => {
    if (!/^https?:$/.test(safeProtocol(url))) event.preventDefault();
  });
  created.webContents.on('did-start-loading', () => announce(true));
  created.webContents.on('did-stop-loading', () => {
    current = created.webContents.getURL() || current;
    announce(false);
  });
  created.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    // -3 is ERR_ABORTED, which is what a navigation the user replaced looks like.
    if (!isMainFrame || code === -3) return;
    announce(false, `${description || 'The page could not be loaded'} (${url})`);
  });

  window.contentView.addChildView(created);
  attachedTo = window;
  return created;
}

const safeProtocol = (url: string): string => {
  try {
    return new URL(url).protocol;
  } catch {
    return '';
  }
};

/** Opens a page, building the view on first use. The caller has already vetted the URL. */
export function open(window: BrowserWindow, url: string): void {
  if (!view || view.webContents.isDestroyed() || attachedTo !== window) {
    view?.webContents.close();
    view = build(window);
  }
  current = url;
  announce(true);
  void view.webContents.loadURL(url).catch((error) => announce(false, (error as Error).message));
}

/**
 * Where the pane is, in window coordinates.
 *
 * The renderer measures it, because the renderer is what lays it out — a main process that tried
 * to work out where a flex child ended up would be guessing at a number the DOM already knows.
 * A zero-sized rectangle means the pane is closed, and the view is taken off screen rather than
 * destroyed so that going back to it does not reload the page.
 */
export function setBounds(bounds: Rectangle | null): void {
  if (!view || view.webContents.isDestroyed()) return;
  if (!bounds || bounds.width < 1 || bounds.height < 1) {
    view.setVisible(false);
    return;
  }
  view.setBounds({
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  });
  view.setVisible(true);
}

export function goBack(): void {
  if (view && !view.webContents.isDestroyed() && view.webContents.navigationHistory.canGoBack()) {
    view.webContents.navigationHistory.goBack();
  }
}

export function reload(): void {
  if (view && !view.webContents.isDestroyed()) view.webContents.reload();
}

/** Tears the page down. Called when the pane is closed for good, and when the window goes. */
export function close(): void {
  if (!view) return;
  const going = view;
  view = null;
  attachedTo = null;
  current = '';
  if (!going.webContents.isDestroyed()) going.webContents.close();
}

export const openUrl = (): string => current;

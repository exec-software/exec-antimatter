import { BrowserWindow, app, ipcMain, screen, shell, type Rectangle } from 'electron';
import { join } from 'path';
import { existsSync, readFileSync } from 'fs';
import { appEvents } from './index';
import type { ToolWindowAnchor } from '../api/types';

/**
 * Detached tool windows — floating tool windows that are real OS windows.
 *
 * A floating window lives in one of two states:
 * - **Floating (in-app):** rendered as an overlay div inside the main renderer.
 * - **Detached (OS window):** rendered in a real `BrowserWindow` loaded from a dedicated
 *   detached renderer entry.
 *
 * The layout store tracks which windows are detached and where they are. This module owns the
 * lifecycle of the `BrowserWindow`s themselves: creation, bounds sync, and cleanup.
 *
 * The terminal and preview panels are explicitly excluded — their rendering depends on main-window-
 * bound resources (xterm host element, native `WebContentsView`). All other panels detach freely.
 */

// Panels whose rendering depends on main-window-bound resources. These cannot be detached.
const NON_DETACHABLE = new Set(['terminal.shell', 'preview.viewer']);

function isDetachable(id: string): boolean {
  return !NON_DETACHABLE.has(id);
}

interface DetachedWindowRecord {
  window: BrowserWindow;
  toolWindowId: string;
  // Track which display the window is on so we can validate on restore.
  displayId: number;
}

class DetachedWindowManager {
  private windows = new Map<string, DetachedWindowRecord>();
  private isReady = false;

  /** Whether this module is initialized and can accept create/destroy requests. */
  get ready(): boolean {
    return this.isReady;
  }

  /**
   * Initialize after the main window exists. IPC handlers are registered eagerly but
   * deferred until this point.
   */
  initialize(): void {
    this.isReady = true;
    this.registerHandlers();
  }

  /**
   * Create a new detached OS window for a tool window.
   *
   * Returns the BrowserWindow ID so the renderer can track it.
   */
  create(toolWindowId: string, bounds?: Rectangle): BrowserWindow | null {
    if (!this.isReady) return null;
    if (!isDetachable(toolWindowId)) return null;

    // Remove existing if there is one.
    this.close(toolWindowId);

    const window = this.buildWindow(toolWindowId, bounds);
    const point = { x: Math.round(bounds?.x ?? window.getBounds().x), y: Math.round(bounds?.y ?? window.getBounds().y) };
    const display = screen.getDisplayMatching(point);

    this.windows.set(toolWindowId, { window, toolWindowId, displayId: display.id });
    window.on('closed', () => this.windows.delete(toolWindowId));

    // Relay app events to this detached window so its stores stay live.
    const relay = (channel: string, payload: unknown) => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(channel, payload);
      }
    };

    // Subscribe to the app event bus and relay events.
    const unsubscribe = (appEvents as any).subscribe((event: { channel: string; payload: unknown }) => {
      relay(event.channel, event.payload);
    });

    // Also relay the initial appearance snapshot so the detached window has its theme on load.
    if (!window.webContents.isDestroyed()) {
      window.webContents.send('detached:ready', { toolWindowId });
    }

    window.on('closed', unsubscribe);

    return window;
  }

  /**
   * Close the detached window for a tool window.
   */
  close(toolWindowId: string): void {
    const record = this.windows.get(toolWindowId);
    if (record) {
      const win = record.window;
      if (!win.isDestroyed()) {
        // Grab the bounds before closing, so the renderer can persist them.
        const bounds = win.getBounds();
        win.webContents.send('detached:close', { toolWindowId, bounds });
        win.close();
      }
    }
  }

  /**
   * Get the current bounds of a detached window, if any.
   */
  getBounds(toolWindowId: string): Rectangle | null {
    const record = this.windows.get(toolWindowId);
    return record?.window.getBounds() ?? null;
  }

  /**
   * List all currently detached tool window IDs and their bounds.
   */
  list(): Array<{ toolWindowId: string; bounds: Rectangle }> {
    return [...this.windows.values()].map((record) => ({
      toolWindowId: record.toolWindowId,
      bounds: record.window.getBounds(),
    }));
  }

  /**
   * Restore persisted detached windows after a restart.
   *
   * Called from the main index after the main window is ready and the layout store
   * has been synced with the renderer.
   */
  restorePersisted(detachedIds: string[], geometry: Record<string, { x: number; y: number; width: number; height: number }>, _placement: Record<string, ToolWindowAnchor>): void {
    if (!this.isReady) return;

    const displays = screen.getAllDisplays();
    const displayBoundsMap = new Map<number, Rectangle>();
    for (const d of displays) {
      const b = d.bounds;
      displayBoundsMap.set(d.id, { x: b.x, y: b.y, width: b.width, height: b.height });
    }

    for (const id of detachedIds) {
      if (!isDetachable(id)) continue;
      const rect = geometry[id];
      if (!rect) continue;

      // Validate that the bounds fall within some current display.
      // If the display is gone, clamp to the primary display.
      let bounds: Rectangle = rect;
      const testPoint = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const matchedDisplay = screen.getDisplayMatching(testPoint);

      if (!displayBoundsMap.has(matchedDisplay.id)) {
        // Display is gone — clamp to the largest available display.
        const primary = displays.reduce((a, b) => (b.bounds.width * b.bounds.height > a.bounds.width * a.bounds.height ? b : a));
        const pBounds = primary.bounds;
        bounds = {
          x: Math.max(pBounds.x, Math.min(rect.x, pBounds.x + pBounds.width - rect.width)),
          y: Math.max(pBounds.y, Math.min(rect.y, pBounds.y + pBounds.height - rect.height)),
          width: Math.min(rect.width, pBounds.width),
          height: Math.min(rect.height, pBounds.height),
        };
      }

      this.create(id, bounds);
    }
  }

  /** Clean up all detached windows. */
  dispose(): void {
    for (const record of this.windows.values()) {
      if (!record.window.isDestroyed()) {
        record.window.close();
      }
    }
    this.windows.clear();
  }

  private buildWindow(toolWindowId: string, bounds?: Rectangle): BrowserWindow {
    const window = new BrowserWindow({
      width: bounds?.width ?? 500,
      height: bounds?.height ?? 400,
      x: bounds?.x ?? undefined,
      y: bounds?.y ?? undefined,
      minWidth: 280,
      minHeight: 180,
      titleBarStyle: 'default',
      show: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false,
        webSecurity: true,
      },
    });

    // Load the detached renderer entry.
    if (process.env.VITE_DEV_SERVER_URL) {
      void window.loadURL(`${process.env.VITE_DEV_SERVER_URL}detached.html`);
    } else {
      void window.loadFile(join(__dirname, '../renderer/detached.html'));
    }

    window.once('ready-to-show', () => {
      if (!window.isDestroyed()) window.show();
    });

    // Links open in the external browser.
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.setWindowOpenHandler((details) => {
      void shell.openExternal(details.url);
      return { action: 'deny' };
    });

    // Bounds change: relay to the renderer for persistence.
    window.on('resize', () => {
      const b = window.getBounds();
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send('detached:bounds', { toolWindowId, bounds: b });
      }
    });
    window.on('move', () => {
      const b = window.getBounds();
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send('detached:bounds', { toolWindowId, bounds: b });
      }
    });

    return window;
  }

  private registerHandlers(): void {
    ipcMain.handle('detached:create', (_event, toolWindowId: string, bounds?: Rectangle) => {
      const win = this.create(toolWindowId, bounds);
      return win ? { id: toolWindowId } : null;
    });

    ipcMain.handle('detached:close', (_event, toolWindowId: string) => {
      this.close(toolWindowId);
      return true;
    });

    ipcMain.handle('detached:bounds', (_event, toolWindowId: string) => {
      return this.getBounds(toolWindowId);
    });

    ipcMain.handle('detached:list', () => {
      return this.list();
    });

    ipcMain.handle('detached:is-detachable', (_event, toolWindowId: string) => {
      return isDetachable(toolWindowId);
    });
  }
}

const manager = new DetachedWindowManager();

export default manager;
export { isDetachable, NON_DETACHABLE };

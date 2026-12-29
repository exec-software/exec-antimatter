/**
 * Where a background lives on disk, and how it is chosen.
 *
 * Chosen files are copied into the application's own directory rather than referenced where they
 * sit. A wallpaper that stops working because a photo was moved out of Downloads is a bad
 * wallpaper, and -- the part that matters more -- serving an arbitrary path the renderer asked
 * for would turn the background into a way to read any file on the machine. Everything served
 * here is inside one directory and is checked to still be inside it after symbolic links are
 * resolved.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import type { BrowserWindow, Dialog, IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  BACKGROUND_SCHEME, MAX_BACKGROUND_BYTES, NO_BACKGROUND,
  type BackgroundChoice, normalizeBackground, validateBackgroundPage,
} from '../api/lambdaBackground';

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif'];
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v'];

export class BackgroundStore {
  private readonly file: string;

  constructor(private readonly directory: string) {
    this.file = join(directory, 'background.json');
  }

  private get media(): string {
    return join(this.directory, 'media');
  }

  get(): BackgroundChoice {
    try {
      return normalizeBackground(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      // Missing, unreadable, or corrupt all mean the same thing to someone looking at a screen.
      return { ...NO_BACKGROUND };
    }
  }

  set(patch: Partial<BackgroundChoice>): BackgroundChoice {
    const next = normalizeBackground({ ...this.get(), ...patch });
    if (next.source === 'web' && next.url) next.url = validateBackgroundPage(next.url);
    mkdirSync(this.directory, { recursive: true });
    writeFileSync(this.file, JSON.stringify(next, null, 2));
    if (next.source !== 'image' && next.source !== 'video') this.sweep(null);
    return next;
  }

  clear(): BackgroundChoice {
    return this.set({ source: 'none', url: '', name: '' });
  }

  /** Copies a chosen file in and makes it the background. */
  adopt(path: string, kind: 'image' | 'video'): BackgroundChoice {
    const extension = extname(path).slice(1).toLowerCase();
    const allowed = kind === 'image' ? IMAGE_EXTENSIONS : VIDEO_EXTENSIONS;
    if (!allowed.includes(extension)) {
      throw new Error(`Choose ${kind === 'image' ? 'an image' : 'a video'} file (${allowed.join(', ')}).`);
    }
    const size = statSync(path).size;
    if (size > MAX_BACKGROUND_BYTES) throw new Error('That file is too large to use as a background.');

    mkdirSync(this.media, { recursive: true });
    // One name per kind, so adopting a second image replaces the first rather than accumulating.
    const name = `${kind}.${extension}`;
    this.sweep(name);
    copyFileSync(path, join(this.media, name));
    return this.set({
      source: kind,
      // The query string is what makes the renderer reload it after a replacement.
      url: `${BACKGROUND_SCHEME}://media/${name}?v=${Date.now().toString(36)}`,
      name: basename(path),
    });
  }

  /** Removes every stored background file except the one named. */
  private sweep(keep: string | null): void {
    try {
      for (const entry of readdirSync(this.media)) {
        if (entry !== keep) rmSync(join(this.media, entry), { force: true });
      }
    } catch { /* nothing stored yet */ }
  }

  /**
   * Resolves a wallpaper URL to a real file inside the media directory, or throws.
   *
   * `antimatter-wallpaper://media/<name>`. The path is resolved and then checked against the
   * directory with `realpathSync`, so a symbolic link planted in there cannot reach out of it.
   */
  resolve(rawUrl: string): string {
    const url = new URL(rawUrl);
    if (url.host !== 'media') throw new Error('Unknown background host.');
    const candidate = resolve(this.media, `.${decodeURIComponent(url.pathname)}`);
    if (!existsSync(candidate)) throw new Error('No such background.');
    const real = realpathSync(candidate);
    const root = realpathSync(this.media);
    if (real !== root && !real.startsWith(root + '/')) throw new Error('Outside the background directory.');
    return real;
  }
}

export function registerLambdaBackgroundIpc(options: {
  ipcMain: IpcMain;
  authorize(event: IpcMainInvokeEvent): void;
  dialog: Dialog;
  getWindow(): BrowserWindow | null;
  store: BackgroundStore;
}): void {
  const { ipcMain, authorize, dialog, getWindow, store } = options;

  ipcMain.handle('lambda-background:get', (event) => { authorize(event); return store.get(); });

  ipcMain.handle('lambda-background:set', (event, patch: unknown) => {
    authorize(event);
    if (!patch || typeof patch !== 'object') throw new Error('Invalid background.');
    return store.set(patch as Partial<BackgroundChoice>);
  });

  ipcMain.handle('lambda-background:clear', (event) => { authorize(event); return store.clear(); });

  ipcMain.handle('lambda-background:choose', async (event, kind: unknown) => {
    authorize(event);
    if (kind !== 'image' && kind !== 'video') throw new Error('Choose an image or a video.');
    const window = getWindow();
    if (!window) throw new Error('Main window unavailable.');
    const result = await dialog.showOpenDialog(window, {
      title: kind === 'image' ? 'Choose a background image' : 'Choose a background video',
      properties: ['openFile'],
      filters: [{
        name: kind === 'image' ? 'Images' : 'Video',
        extensions: kind === 'image' ? IMAGE_EXTENSIONS : VIDEO_EXTENSIONS,
      }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return store.adopt(result.filePaths[0], kind);
  });
}

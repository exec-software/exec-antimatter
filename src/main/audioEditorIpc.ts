import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { AUDIO_ASSET_BYTES, AUDIO_EXPORT_SECONDS, AUDIO_PORTABLE_BYTES, type AudioCreateOptions, type AudioEdit, type AudioImport } from '../api/audioEditor';
import * as documents from './audioDocuments';

interface Dependencies {
  authorize(event: IpcMainInvokeEvent, writing: boolean): void;
  window(): BrowserWindow | null;
  changed(id: string | null): void;
  beforeRemove?(id: string): void;
  activity(event: IpcMainInvokeEvent, state: { playing: boolean; exporting: boolean }): void;
}

function boundedFile(path: string, limit: number): Buffer {
  const selected = lstatSync(path);
  if (!selected.isFile() || selected.isSymbolicLink()) { throw new Error('Choose an audio file rather than a symbolic link.'); }
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) { throw new Error('The selected file is not a supported size.'); }
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const received = readSync(fd, bytes, count, bytes.length - count, null);
      if (received === 0) { break; }
      count += received;
    }
    if (count !== stat.size) { throw new Error('The selected file changed while it was being read.'); }
    return bytes.subarray(0, count);
  } finally { closeSync(fd); }
}

export function registerAudioEditorIpc(deps: Dependencies): void {
  ipcMain.handle('audio-editor:activity', (event, state: unknown) => {
    deps.authorize(event, false);
    const raw = state as { playing?: unknown; exporting?: unknown } | null;
    if (!raw || typeof raw.playing !== 'boolean' || typeof raw.exporting !== 'boolean') {
      throw new Error('Invalid audio workbench activity.');
    }
    deps.activity(event, { playing: raw.playing, exporting: raw.exporting });
  });
  const settle = (view: ReturnType<typeof documents.read>) => { deps.changed(view.document.id); return view; };
  const choose = async (title: string, extensions: string[]) => {
    const options = { title, properties: ['openFile' as const], filters: [{ name: 'Audio files', extensions }] };
    const parent = deps.window();
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0] ?? null;
  };
  const save = async (event: IpcMainInvokeEvent, title: string, name: string, extension: string, bytes: string | Buffer) => {
    const options = { title, defaultPath: `${basename(name).replace(/[^a-zA-Z0-9 _.-]/g, '_').slice(0, 120) || 'Audio'}.${extension}`,
      filters: [{ name: 'Audio', extensions: [extension] }] };
    const parent = deps.window();
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) { return false; }
    deps.authorize(event, false);
    const temporary = join(dirname(result.filePath), `.antimatter-export-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
      renameSync(temporary, result.filePath);
    } finally { rmSync(temporary, { force: true }); }
    return true;
  };
  ipcMain.handle('audio-editor:list', (event) => { deps.authorize(event, false); return documents.list(); });
  ipcMain.handle('audio-editor:read', (event, id: string) => { deps.authorize(event, false); return documents.read(id); });
  ipcMain.handle('audio-editor:create', (event, options: unknown) => {
    deps.authorize(event, true); return settle(documents.create(options as AudioCreateOptions));
  });
  ipcMain.handle('audio-editor:edit', (event, id: string, revision: number, edits: unknown) => {
    deps.authorize(event, true); return settle(documents.edit(id, revision, edits as AudioEdit[]));
  });
  for (const direction of ['undo', 'redo'] as const) {
    ipcMain.handle(`audio-editor:${direction}`, (event, id: string, revision: number) => {
      deps.authorize(event, true); return settle(documents[direction](id, revision));
    });
  }
  ipcMain.handle('audio-editor:remove', (event, id: string) => {
    deps.authorize(event, true); deps.beforeRemove?.(id); documents.remove(id); deps.changed(null); return documents.list();
  });
  ipcMain.handle('audio-editor:importAudio', (event, id: string, revision: number, image: unknown) => {
    deps.authorize(event, true); return settle(documents.importAudio(id, revision, image as AudioImport));
  });
  ipcMain.handle('audio-editor:readAsset', (event, id: string, assetId: string) => {
    deps.authorize(event, false); return documents.readAsset(id, assetId);
  });
  ipcMain.handle('audio-editor:importDocument', (event, json: string) => {
    deps.authorize(event, true); return settle(documents.importDocument(json));
  });
  ipcMain.handle('audio-editor:exportDocument', (event, id: string) => {
    deps.authorize(event, false); return documents.exportDocument(id);
  });
  ipcMain.handle('audio-editor:chooseAudio', async (event, id: string, revision: number, trackId?: string, start?: number) => {
    deps.authorize(event, true);
    documents.read(id);
    const path = await choose('Import audio onto a track', ['wav', 'wave']);
    if (!path) { return null; }
    deps.authorize(event, true);
    const dataUrl = `data:audio/wav;base64,${boundedFile(path, AUDIO_ASSET_BYTES).toString('base64')}`;
    return settle(documents.importAudio(id, revision, { name: basename(path), dataUrl, trackId, start }));
  });
  ipcMain.handle('audio-editor:importProject', async (event) => {
    deps.authorize(event, true);
    const path = await choose('Open Antimatter audio project', ['antaudio']);
    if (!path) { return null; }
    deps.authorize(event, true);
    return settle(documents.importDocument(boundedFile(path, AUDIO_PORTABLE_BYTES).toString('utf8')));
  });
  ipcMain.handle('audio-editor:exportProject', async (event, id: string) => {
    deps.authorize(event, false);
    const view = documents.read(id);
    return save(event, 'Export editable audio session', view.document.title, 'antaudio', documents.exportDocument(id));
  });
  ipcMain.handle('audio-editor:exportWav', async (event, name: unknown, dataUrl: unknown) => {
    deps.authorize(event, false);
    if (typeof name !== 'string' || name.length > 500) { throw new Error('Choose a name for the mix.'); }
    const audio = documents.inspectAudioDataUrl(dataUrl);
    if (audio.duration > AUDIO_EXPORT_SECONDS) { throw new Error('WAV mix export supports up to ten minutes at a time.'); }
    return save(event, 'Export WAV mix', name, 'wav', audio.buffer);
  });
}

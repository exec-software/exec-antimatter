import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { IMAGE_ASSET_BYTES, type ImageCreateOptions, type ImageEdit, type ImageRasterImport } from '../api/imageEditor';
import * as documents from './imageDocuments';
import { boundedEncodedImageDimensions } from './preview/imageDimensions';

interface Dependencies {
  authorize(event: IpcMainInvokeEvent, writing: boolean): void;
  window(): BrowserWindow | null;
  changed(id: string | null): void;
  beforeRemove?(id: string): void;
}

function boundedFile(path: string, limit: number): Buffer {
  const selected = lstatSync(path);
  if (!selected.isFile() || selected.isSymbolicLink()) { throw new Error('Choose an image file rather than a symbolic link.'); }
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

export function registerImageEditorIpc(deps: Dependencies): void {
  const settle = (view: ReturnType<typeof documents.read>) => { deps.changed(view.document.id); return view; };
  const choose = async (title: string, extensions: string[]) => {
    const options = { title, properties: ['openFile' as const], filters: [{ name: 'Image files', extensions }] };
    const parent = deps.window();
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0] ?? null;
  };
  const save = async (title: string, name: string, extension: string, bytes: string | Buffer) => {
    const options = { title, defaultPath: `${basename(name).replace(/[^a-zA-Z0-9 _.-]/g, '_').slice(0, 120) || 'Image'}.${extension}`,
      filters: [{ name: 'Image', extensions: [extension] }] };
    const parent = deps.window();
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) { return false; }
    const temporary = join(dirname(result.filePath), `.antimatter-export-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
      renameSync(temporary, result.filePath);
    } finally { rmSync(temporary, { force: true }); }
    return true;
  };
  ipcMain.handle('image-editor:list', (event) => { deps.authorize(event, false); return documents.list(); });
  ipcMain.handle('image-editor:read', (event, id: string) => { deps.authorize(event, false); return documents.read(id); });
  ipcMain.handle('image-editor:create', (event, options: unknown) => {
    deps.authorize(event, true); return settle(documents.create(options as ImageCreateOptions));
  });
  ipcMain.handle('image-editor:edit', (event, id: string, revision: number, edits: unknown) => {
    deps.authorize(event, true); return settle(documents.edit(id, revision, edits as ImageEdit[]));
  });
  for (const direction of ['undo', 'redo'] as const) {
    ipcMain.handle(`image-editor:${direction}`, (event, id: string, revision: number) => {
      deps.authorize(event, true); return settle(documents[direction](id, revision));
    });
  }
  ipcMain.handle('image-editor:remove', (event, id: string) => {
    deps.authorize(event, true); deps.beforeRemove?.(id); documents.remove(id); deps.changed(null); return documents.list();
  });
  ipcMain.handle('image-editor:importRaster', (event, id: string, revision: number, image: unknown) => {
    deps.authorize(event, true); return settle(documents.importRaster(id, revision, image as ImageRasterImport));
  });
  ipcMain.handle('image-editor:readAsset', (event, id: string, assetId: string) => {
    deps.authorize(event, false); return documents.readAsset(id, assetId);
  });
  ipcMain.handle('image-editor:importDocument', (event, json: string) => {
    deps.authorize(event, true); return settle(documents.importDocument(json));
  });
  ipcMain.handle('image-editor:exportDocument', (event, id: string) => {
    deps.authorize(event, false); return documents.exportDocument(id);
  });
  ipcMain.handle('image-editor:chooseRaster', async (event, id: string, revision: number) => {
    deps.authorize(event, true);
    documents.read(id);
    const path = await choose('Import image as a layer', ['png', 'jpg', 'jpeg']);
    if (!path) { return null; }
    deps.authorize(event, true);
    const mime = /^\.jpe?g$/i.test(extname(path)) ? 'image/jpeg' : 'image/png';
    const dataUrl = `data:${mime};base64,${boundedFile(path, IMAGE_ASSET_BYTES).toString('base64')}`;
    return settle(documents.importRaster(id, revision, { name: basename(path), dataUrl }));
  });
  ipcMain.handle('image-editor:importProject', async (event) => {
    deps.authorize(event, true);
    const path = await choose('Open Antimatter image project', ['antimage']);
    if (!path) { return null; }
    deps.authorize(event, true);
    return settle(documents.importDocument(boundedFile(path, 128 * 1024 * 1024).toString('utf8')));
  });
  ipcMain.handle('image-editor:exportProject', async (event, id: string) => {
    deps.authorize(event, false);
    const view = documents.read(id);
    return save('Export editable image project', view.document.title, 'antimage', documents.exportDocument(id));
  });
  ipcMain.handle('image-editor:exportPng', async (event, name: unknown, dataUrl: unknown) => {
    deps.authorize(event, false);
    if (typeof name !== 'string' || typeof dataUrl !== 'string' || dataUrl.length > 100 * 1024 * 1024
      || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) {
      throw new Error('Export requires a PNG image.');
    }
    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) { throw new Error('Invalid PNG export.'); }
    boundedEncodedImageDimensions(bytes, 'image/png');
    return save('Export flattened PNG', name, 'png', bytes);
  });
}

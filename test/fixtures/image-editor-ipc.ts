import { dialog, ipcMain, nativeImage, type BrowserWindow } from 'electron';
import * as documents from '../../src/main/imageDocuments';
import { registerImageEditorIpc } from '../../src/main/imageEditorIpc';

let selectedOpenPath: string | null = null;
let selectedSavePath: string | null = null;
export function selectOpenPath(path: string | null): void { selectedOpenPath = path; }
export function selectSavePath(path: string | null): void { selectedSavePath = path; }

/** Real storage, handlers and preload; only native picker choices are substituted. */
export function registerFixture(window: BrowserWindow, root: string): void {
  ipcMain.on('appearance:initial', (event) => { event.returnValue = null; });
  ipcMain.on('desktop:initial', (event) => { event.returnValue = null; });
  documents.useRoot(root);
  documents.configureRasterValidator((bytes, _mediaType, dimensions) => {
    const decoded = nativeImage.createFromBuffer(bytes);
    const size = decoded.getSize();
    if (decoded.isEmpty() || size.width !== dimensions.width || size.height !== dimensions.height) {
      throw new Error('This image could not be decoded safely.');
    }
  });
  dialog.showOpenDialog = (async () => selectedOpenPath
    ? { canceled: false, filePaths: [selectedOpenPath] }
    : { canceled: true, filePaths: [] }) as typeof dialog.showOpenDialog;
  dialog.showSaveDialog = (async () => ({ canceled: !selectedSavePath, filePath: selectedSavePath ?? undefined })) as typeof dialog.showSaveDialog;
  registerImageEditorIpc({
    authorize(event) {
      if (event.sender.id !== window.webContents.id || event.senderFrame !== window.webContents.mainFrame) {
        throw new Error('This window cannot access the Image document store.');
      }
    },
    window: () => window,
    changed: (documentId) => window.webContents.send('image-editor:changed', { documentId }),
  });
}

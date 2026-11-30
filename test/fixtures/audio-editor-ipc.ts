import { dialog, ipcMain, type BrowserWindow } from 'electron';
import * as documents from '../../src/main/audioDocuments';
import { registerAudioEditorIpc } from '../../src/main/audioEditorIpc';

let selectedOpenPath: string | null = null;
let selectedSavePath: string | null = null;
let authorized = true;
let revokeDuringDialog = false;
const activity: { playing: boolean; exporting: boolean }[] = [];
export function selectOpenPath(path: string | null): void { selectedOpenPath = path; }
export function selectSavePath(path: string | null): void { selectedSavePath = path; }
export function setAuthorized(value: boolean): void { authorized = value; }
export function revokeAtDialog(value: boolean): void { revokeDuringDialog = value; }
export function recordedActivity(): typeof activity { return activity; }

/** Exercise real storage, handlers, and preload; substitute only native picker choices. */
export function registerFixture(window: BrowserWindow, root: string): void {
  ipcMain.on('appearance:initial', (event) => { event.returnValue = null; });
  ipcMain.on('desktop:initial', (event) => { event.returnValue = null; });
  documents.useRoot(root);
  dialog.showOpenDialog = (async () => {
    if (revokeDuringDialog) { authorized = false; }
    return selectedOpenPath ? { canceled: false, filePaths: [selectedOpenPath] } : { canceled: true, filePaths: [] };
  }) as typeof dialog.showOpenDialog;
  dialog.showSaveDialog = (async () => {
    if (revokeDuringDialog) { authorized = false; }
    return { canceled: !selectedSavePath, filePath: selectedSavePath ?? undefined };
  }) as typeof dialog.showSaveDialog;
  registerAudioEditorIpc({
    authorize(event) {
      if (!authorized || event.sender.id !== window.webContents.id || event.senderFrame !== window.webContents.mainFrame) {
        throw new Error('This window cannot access the Audio document store.');
      }
    },
    window: () => window,
    changed: (documentId) => window.webContents.send('audio-editor:changed', { documentId }),
    activity: (_event, state) => { activity.push(state); },
  });
}

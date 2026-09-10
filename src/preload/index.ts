import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  // Placeholder for IPC bridge methods
  ping: (): Promise<string> => new Promise((resolve) => resolve('pong')),
});

import { contextBridge, ipcRenderer } from 'electron';
import type { ChatRequest, ProviderConfig } from '../api/types';

contextBridge.exposeInMainWorld('electronAPI', {
  // Providers
  providers: {
    list: (): Promise<ProviderConfig[]> => ipcRenderer.invoke('providers:list'),
    add: (config: ProviderConfig): Promise<boolean> => ipcRenderer.invoke('providers:add', config),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke('providers:delete', id),
  },
  
  // Chat
  chat: {
    complete: (request: ChatRequest): Promise<string> => ipcRenderer.invoke('chat:complete', request),
    startStream: (request: ChatRequest): Promise<void> => ipcRenderer.invoke('chat:stream', request),
  },
  
  // Listen for stream data coming from main process
  onStreamData: (callback: (data: { id: string; content: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { id: string; content: string }) => {
      callback(data);
    };
    ipcRenderer.on('chat:stream-data', handler);
    return () => ipcRenderer.removeListener('chat:stream-data', handler);
  },
});

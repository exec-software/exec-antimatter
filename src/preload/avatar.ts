import { contextBridge, ipcRenderer } from 'electron';
import type { VoiceCommand } from '../api/voice';

// Deliberately separate from the app preload: the companion cannot run tools or read chats.
contextBridge.exposeInMainWorld('desktopAvatar', {
  get: () => ipcRenderer.invoke('avatar:get'),
  openApp: () => ipcRenderer.invoke('avatar:openApp'),
  menu: () => ipcRenderer.invoke('avatar:menu'),
  voiceControl: (command: VoiceCommand) => ipcRenderer.invoke('avatar:voice-control', command),
  onState: (callback: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => callback(state);
    ipcRenderer.on('avatar:state', listener);
    return () => ipcRenderer.removeListener('avatar:state', listener);
  },
});

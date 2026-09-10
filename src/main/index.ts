import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'path';
import { ProviderManager } from '../api/providers';
import type { ChatRequest, StreamCallback } from '../api/types';

// Disable GPU acceleration for performance
app.disableHardwareAcceleration();

let mainWindow: BrowserWindow | null = null;
const providerManager = new ProviderManager();

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    title: 'Antimatter',
    backgroundColor: '#0D1117',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/dist-electron/index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler((details) => {
    require('electron').shell.openExternal(details.url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Provider management IPC handlers
ipcMain.handle('providers:list', () => {
  return providerManager.listProviders();
});

ipcMain.handle('providers:add', (_event, config) => {
  providerManager.addConfig(config);
  providerManager.saveToStorage();
  return true;
});

ipcMain.handle('providers:delete', (_event, id: string) => {
  providerManager.getProvider(id)?.config && providerManager.providers.delete(id);
  providerManager.saveToStorage();
  return true;
});

// Chat IPC handlers  
ipcMain.handle('chat:complete', async (_event, request: ChatRequest) => {
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);
  return provider.chat(request);
});

ipcMain.handle('chat:stream', async (_event, request: ChatRequest) => {
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);
  
  return new Promise<void>((resolve, reject) => {
    const callback: StreamCallback = (data) => {
      // Forward stream data back to renderer via mainWindow
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('chat:stream-data', data);
      }
    };

    provider.stream(request, callback).then(resolve).catch(reject);
  });
});

// Stream listener for renderer
ipcMain.on('chat:stream-started', (event) => {
  // Acknowledge stream start - renderer waits and sends data in chunks
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

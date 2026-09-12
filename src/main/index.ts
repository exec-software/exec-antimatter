import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';
import { join } from 'path';
import { ProviderManager } from '../api/providers';
import type { AccessMode, ChatRequest, Message, StreamCallback } from '../api/types';
import * as beholdd from './beholdd';
import * as mcp from './mcp';
import * as mcpStore from './mcpStore';
import { buildToolset, decide, denialReason, tierOf, type ToolTarget } from './toolPolicy';
import { probeSource } from './probe';
import * as sourceStore from './sourceStore';
import type { InferenceSource } from './sourceStore';

// Disable GPU acceleration for performance
app.disableHardwareAcceleration();

/** How many times the model may call tools and be asked again before we stop. */
const MAX_TOOL_ROUNDS = 8;

let mainWindow: BrowserWindow | null = null;
const providerManager = ProviderManager.fromConfigs(sourceStore.list());

const send = (channel: string, payload: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
};

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    title: 'Antimatter',
    backgroundColor: '#141414',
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

// Inference source IPC handlers
ipcMain.handle('providers:list', () => providerManager.listProviders());

ipcMain.handle('providers:add', (_event, source: InferenceSource) => {
  const saved = sourceStore.save({ ...source, createdAt: source.createdAt || Date.now() });
  providerManager.addConfig(saved);
  return saved;
});

ipcMain.handle('providers:delete', (_event, id: string) => {
  providerManager.removeProvider(id);
  sourceStore.remove(id);
  return true;
});

ipcMain.handle('providers:probe', (_event, options: { baseUrl: string; apiKey?: string }) =>
  probeSource(options.baseUrl, options.apiKey)
);

ipcMain.handle('providers:storeInfo', () => ({
  path: sourceStore.storeLocation(),
  encrypted: sourceStore.keysAreEncrypted(),
}));

// Chat IPC handlers
ipcMain.handle('chat:complete', async (_event, request: ChatRequest) => {
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);
  return provider.chat(request);
});

/** Approvals in flight, keyed by the call the renderer was asked about. */
const pendingApprovals = new Map<string, (approved: boolean) => void>();

function askPermission(payload: Record<string, unknown> & { callId: string }): Promise<boolean> {
  return new Promise((resolve) => {
    pendingApprovals.set(payload.callId, resolve);
    send('tools:approval-request', payload);
  });
}

ipcMain.handle('tools:approve', (_event, callId: string, approved: boolean) => {
  const resolve = pendingApprovals.get(callId);
  pendingApprovals.delete(callId);
  resolve?.(approved);
  return true;
});

/**
 * Runs one tool the model asked for: decides whether it may run at all, reports each
 * state change to the renderer, and returns the text the model sees next.
 */
async function runToolCall(
  requestId: string,
  callId: string,
  target: ToolTarget,
  rawArguments: string,
  mode: AccessMode
): Promise<string> {
  let args: Record<string, unknown> = {};
  try {
    args = rawArguments ? JSON.parse(rawArguments) : {};
  } catch {
    const text = `Antimatter could not read the arguments for ${target.toolName}: ${rawArguments.slice(0, 200)}`;
    send('tools:activity', { requestId, callId, status: 'failed', result: text });
    return text;
  }

  const tier = tierOf(target.toolName);
  const base = {
    requestId,
    callId,
    serverId: target.serverId,
    serverName: target.serverName,
    toolName: target.toolName,
    tier,
    args: JSON.stringify(args, null, 2),
  };
  const decision = decide(target.toolName, mode);

  if (decision === 'deny') {
    const text = denialReason(target.toolName);
    send('tools:activity', { ...base, status: 'denied', result: text });
    return text;
  }

  if (decision === 'ask') {
    send('tools:activity', { ...base, status: 'pending', awaitingApproval: true });
    const approved = await askPermission({ ...base, callId });
    if (!approved) {
      const text = `${target.toolName} was declined, so nothing ran.`;
      send('tools:activity', { ...base, status: 'denied', awaitingApproval: false, result: text });
      return text;
    }
  }

  send('tools:activity', { ...base, status: 'running', awaitingApproval: false });
  const result = await mcp.callTool(target.serverId, target.toolName, args);
  send('tools:activity', {
    ...base,
    status: result.ok ? 'done' : 'failed',
    awaitingApproval: false,
    result: result.text.slice(0, 4000),
  });

  return result.text || (result.ok ? '(the tool returned nothing)' : 'the tool reported an error');
}

ipcMain.handle('chat:stream', async (_event, request: ChatRequest) => {
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);

  const requestId = request.requestId ?? request.model;
  const mode: AccessMode = request.accessMode ?? 'ask';
  const callback: StreamCallback = (data) => send('chat:stream-data', data);

  const toolset = request.useTools === false ? null : buildToolset(mcp.enabledTools());
  const tools = toolset?.definitions.length ? toolset.definitions : undefined;
  const messages: Message[] = [...request.messages];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const result = await provider.stream({ ...request, messages, tools }, callback);
    if (!result.toolCalls.length || !toolset) return;

    messages.push({
      id: `assistant_${round}`,
      role: 'assistant',
      content: result.content,
      toolCalls: result.toolCalls,
    });

    for (const call of result.toolCalls) {
      const target = toolset.lookup.get(call.function.name);
      const text = target
        ? await runToolCall(requestId, call.id, target, call.function.arguments, mode)
        : `Antimatter has no tool named ${call.function.name}.`;

      messages.push({ id: call.id, role: 'tool', toolCallId: call.id, name: call.function.name, content: text });
    }
  }

  callback({
    id: requestId,
    content: `\n\n_Stopped after ${MAX_TOOL_ROUNDS} rounds of tool calls._`,
  });
});

// MCP IPC handlers
ipcMain.handle('mcp:list', () => mcp.statuses());
ipcMain.handle('mcp:connect', (_event, id: string) => mcp.connect(id));
ipcMain.handle('mcp:disconnect', (_event, id: string) => mcp.disconnect(id));
ipcMain.handle('mcp:connectEnabled', () => mcp.connectEnabled());
ipcMain.handle('mcp:refresh', (_event, id: string) => mcp.refresh(id));

ipcMain.handle('mcp:setEnabled', async (_event, id: string, enabled: boolean) => {
  mcpStore.update(id, { enabled });
  return enabled ? mcp.connect(id) : mcp.disconnect(id);
});

ipcMain.handle('mcp:setToolEnabled', (_event, id: string, toolName: string, enabled: boolean) => {
  const server = mcpStore.list().find((entry) => entry.id === id);
  if (!server) return null;
  const disabled = new Set(server.disabledTools ?? []);
  enabled ? disabled.delete(toolName) : disabled.add(toolName);
  mcpStore.update(id, { disabledTools: [...disabled] });
  return mcp.statuses().find((status) => status.id === id) ?? null;
});

ipcMain.handle('mcp:call', (_event, id: string, toolName: string, args: Record<string, unknown>) =>
  mcp.callTool(id, toolName, args ?? {})
);

ipcMain.handle('mcp:workspace', () => mcpStore.workspace());

// Servers read the workspace path when they spawn, so reconnect them to pick up a new one.
ipcMain.handle('mcp:setWorkspace', async (_event, directory: string | null) => {
  const applied = mcpStore.setWorkspace(directory);
  await mcp.shutdown();
  await mcp.connectEnabled();
  return applied;
});

ipcMain.handle('mcp:storeInfo', () => ({ path: mcpStore.storeLocation() }));

// Local beholdd server IPC handlers
ipcMain.handle('beholdd:info', () => beholdd.info());
ipcMain.handle('beholdd:status', () => beholdd.status());
ipcMain.handle('beholdd:start', (_event, options: { configPath?: string; host?: string; port?: number }) =>
  beholdd.start(options ?? {})
);
ipcMain.handle('beholdd:restart', (_event, options: { configPath?: string; host?: string; port?: number }) =>
  beholdd.restart(options ?? {})
);
ipcMain.handle('beholdd:stop', () => beholdd.stop());

// Workspace IPC handlers
ipcMain.handle('workspace:choose-directory', async () => {
  const options: OpenDialogOptions = {
    title: 'Choose working directory',
    properties: ['openDirectory', 'createDirectory'],
  };
  const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
  return result.canceled ? null : result.filePaths[0] ?? null;
});

ipcMain.handle('workspace:choose-file', async (_event, options?: { title?: string; filters?: Electron.FileFilter[] }) => {
  const dialogOptions: OpenDialogOptions = {
    title: options?.title ?? 'Choose a file',
    filters: options?.filters,
    properties: ['openFile'],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  return result.canceled ? null : result.filePaths[0] ?? null;
});

app.whenReady().then(async () => {
  await createWindow();
  // Adopt whatever MCP servers are installed on first run, then bring the enabled ones up.
  mcpStore.ensureSeeded();
  mcp.connectEnabled().catch((error) => console.error('[mcp] initial connect failed:', error));
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  beholdd.stopOnQuit();
  void mcp.shutdown();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

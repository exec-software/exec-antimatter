import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';
import { dirname, join } from 'path';
import { ProviderManager } from '../api/providers';
import type { AccessMode, ChatRequest } from '../api/types';
import * as beholdd from './beholdd';
import * as mcp from './mcp';
import * as mcpStore from './mcpStore';
import { MAX_TOOL_ROUNDS, runToolLoop, type ToolActivity } from './toolLoop';
import { readConfig, validateForDispatch } from './orchestrator/config';
import { Orchestrator, type WorkflowSnapshot } from './orchestrator/orchestrator';
import { createRunner } from './orchestrator/runner';
import { createTracker } from './orchestrator/tracker';
import { loadWorkflow } from './orchestrator/workflow';
import { probeSource } from './probe';
import * as sourceStore from './sourceStore';
import type { InferenceSource } from './sourceStore';

// Disable GPU acceleration for performance
app.disableHardwareAcceleration();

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

ipcMain.handle('chat:stream', async (_event, request: ChatRequest) => {
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);

  const runId = request.requestId ?? request.model;
  const mode: AccessMode = request.accessMode ?? 'ask';

  const result = await runToolLoop({
    provider,
    request,
    runId,
    mode,
    onContent: (content) => send('chat:stream-data', { id: runId, content }),
    // The renderer keys activity by the message it belongs to.
    onActivity: (activity: ToolActivity) => send('tools:activity', { ...activity, requestId: activity.runId }),
    requestApproval: (activity) => askPermission({ ...activity, requestId: activity.runId }),
  });

  if (result.stoppedAtLimit) {
    send('chat:stream-data', {
      id: runId,
      content: `\n\n_Stopped after ${MAX_TOOL_ROUNDS} rounds of tool calls._`,
    });
  }
});

/**
 * The Symphony orchestrator (exec/directives/symphony), wired to Antimatter's own pieces:
 * WORKFLOW.md at the project root is the policy, the tracker comes from that file, and a turn
 * runs through our provider and tool loop rather than a separate agent subprocess.
 */
const workflowPath = () => join(app.getAppPath(), 'WORKFLOW.md');

/** Re-read on every tick, so a workflow fixed on disk recovers without a restart (§6.2). */
const loadWorkflowSnapshot = (): WorkflowSnapshot => {
  const definition = loadWorkflow(workflowPath());
  // Relative paths in the workflow resolve beside the workflow file, not beside the process.
  const config = readConfig(definition, dirname(definition.path));
  return { config, promptTemplate: definition.promptTemplate, problems: validateForDispatch(config) };
};

const orchestratorRunner = createRunner({
  resolveProvider: (config) => {
    // A workflow may pin the source and model; otherwise take the first configured source.
    const configs = providerManager.listProviders();
    const chosen = config.runner.providerId
      ? configs.find((entry) => entry.id === config.runner.providerId || entry.name === config.runner.providerId)
      : configs[0];
    if (!chosen) throw new Error('No inference source is configured for the orchestrator to use.');

    const provider = providerManager.getProvider(chosen.id);
    if (!provider) throw new Error(`Provider ${chosen.id} is not available.`);

    const model = config.runner.model ?? chosen.models[0]?.id;
    if (!model) throw new Error(`Source ${chosen.name} lists no models; refresh it in Settings.`);

    return { provider, providerId: chosen.id, model };
  },
  // Tool servers read their workspace when they spawn, so this reconnects them.
  useWorkspace: async (path) => {
    mcpStore.setWorkspace(path);
    await mcp.shutdown();
    await mcp.connectEnabled();
  },
  onActivity: (activity) => send('orchestrator:activity', activity),
  onContent: (runId, content) => send('orchestrator:content', { runId, content }),
  log: (event) => {
    const where = event.issueIdentifier ? ` ${event.issueIdentifier}` : '';
    console[event.level === 'error' ? 'error' : 'log'](`[symphony]${where} ${event.message}`);
    send('orchestrator:log', { ...event, at: Date.now() });
  },
});

const orchestrator = new Orchestrator({
  loadWorkflow: loadWorkflowSnapshot,
  createTracker,
  runAgent: orchestratorRunner,
  log: (event) => {
    const where = event.issueIdentifier ? ` ${event.issueIdentifier}` : '';
    console[event.level === 'error' ? 'error' : 'log'](`[symphony]${where} ${event.message}`);
    send('orchestrator:log', { ...event, at: Date.now() });
  },
});

ipcMain.handle('orchestrator:start', async () => {
  await orchestrator.start();
  return orchestrator.snapshot();
});
ipcMain.handle('orchestrator:stop', async () => {
  await orchestrator.stop();
  return orchestrator.snapshot();
});
ipcMain.handle('orchestrator:tick', async () => {
  await orchestrator.tick();
  return orchestrator.snapshot();
});
ipcMain.handle('orchestrator:snapshot', () => orchestrator.snapshot());

/** Lets the UI show why dispatch is blocked before anything is started. */
ipcMain.handle('orchestrator:workflow', () => {
  try {
    const snapshot = loadWorkflowSnapshot();
    return {
      path: workflowPath(),
      ok: snapshot.problems.length === 0,
      problems: snapshot.problems,
      config: snapshot.config,
      promptChars: snapshot.promptTemplate.length,
    };
  } catch (error) {
    return { path: workflowPath(), ok: false, problems: [(error as Error).message], config: null, promptChars: 0 };
  }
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

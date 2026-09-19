import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, shell, Tray, type OpenDialogOptions } from 'electron';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'path';
import { insideWorkspace } from '../../mcp/workspace';
import { ProviderManager } from '../api/providers';
import type {
  AccessMode,
  ChatRequest,
  Message,
  ModelDeclaration,
  ModelMetadataPatch,
  ToolDefinition,
} from '../api/types';
import * as delegation from './agents/delegation';
import { resolveAgentModel } from './agents/modelResolution';
import * as agentRunner from './agents/runner';
import * as profiles from './agents/profiles';
import * as routing from './agents/routing';
import * as agents from './agents/registry';
import * as router from './agents/router';
import * as taskQueue from './agents/tasks';
import type { NewTask } from './agents/tasks';
import type { Task } from './agents/types';
import { ActiveTurns } from './activeTurns';
import * as beholdd from './beholdd';
import * as llamaVulkan from './llamaVulkan';
import * as envDebug from './environment/debug';
import * as envExec from './environment/exec';
import * as envFiles from './environment/files';
import * as editLock from './editLock';
import { isAllowedExternalUrl } from './externalLinks';
import * as carbon from './carbon';
import * as conversations from './conversations';
import type { RecoveryTrigger } from './recovery/shell';
import { wireRecovery } from './recovery/wire';
import * as mcp from './mcp';
import { withMcpControl, withMcpWorkspace } from './mcpLease';
import * as mcpStore from './mcpStore';
import { fitToBudget, fitWithCompactionNotice, isCompactionNotice, promptBudget } from './context';
import { mergeInstructions, withSituation, type Situation } from './prompt';
import { HubService } from './hub/service';
import { detectInstallation } from './updates/installation';
import {
  AutomaticRestartCoordinator,
  automaticRestartBlockers,
  type RendererRestartPreparation,
} from './updates/coordinator';
import { relaunchAfterExit } from './updates/restart';
import { UpdateService } from './updates/service';
import type { HubSearchQuery } from './hub/types';
import * as modelCatalog from './modelCatalog';
import * as modelChoice from './modelChoice';
import { createLastUsedModel } from './lastUsedModel';
import * as modelProfiles from './modelProfiles';
import * as capture from './preview/capture';
import * as eyes from './preview/eyes';
import { hideWindowWithPreviewCleanup } from './preview/lifecycle';
import * as pane from './preview/pane';
import { withPreview } from './preview/tools';
import { previewableUrl } from './preview/targets';
import { boundPreviewImage, type ImagePreviewRequest } from './preview/workspace';
import { runToolLoop, type ToolActivity, type ToolRuntime } from './toolLoop';
import { explicitlyRequiredTool } from './toolIntent';
import { buildToolset } from './toolPolicy';
import { readConfig, validateForDispatch } from './orchestrator/config';
import { Orchestrator, type WorkflowSnapshot } from './orchestrator/orchestrator';
import {
  createRunner,
  type RunnerTranscriptSnapshot,
  type RunnerTurnContext,
  type RunnerTurnResult,
} from './orchestrator/runner';
import { createTracker, registerTracker } from './orchestrator/tracker';
import { loadWorkflow } from './orchestrator/workflow';
import { ensureWorkspace, workspaceKey } from './orchestrator/workspace';
import { mergeProbedModels, persistedModel, probeSource } from './probe';
import { refreshSource } from './sourceRefresh';
import { isActiveStage, type ItemDraft, type ItemKind, type ItemStatus, type SnitchItem, type SnitchRelease } from './snitch/model';
import { decodeIssueId, ownsSnitchTarget, Pipeline } from './snitch/pipeline';
import * as snitch from './snitch/store';
import * as sourceStore from './sourceStore';
import { validateCredentialUpdate, validateNewSource, validateProbeInput } from './sourceInput';
import * as terminal from './terminal';
import * as transcriptCache from './transcripts';
import type { InferenceSource } from './sourceStore';
import { Sampler } from './vitals/sampler';

// Disable GPU acceleration for performance
app.disableHardwareAcceleration();

// All scheduler claims and MCP workspace leases are process-local. A second Antimatter process
// would therefore be a second authority over the same durable queues and repositories, so keep
// one desktop instance and focus it when another launch is attempted.
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let desktopReady = false;
// safeStorage is unavailable while Electron is still importing the main module. Populate this
// registry inside app.whenReady(), before the renderer can ask for its source list.
const providerManager = new ProviderManager();

/**
 * The Vulkan bridge is a separate, temporary llama.cpp source. Starting it is tied to selecting
 * that source, not to app launch. Every other request retires it first so the same 30B checkpoint
 * cannot remain resident in both app-managed engines.
 */
providerManager.usePrepareProvider(async (providerId) => {
  const conflict = llamaVulkan.managedSourceConflict(providerId, (id) => providerManager.busy(id));
  if (conflict) throw new Error(conflict);
  if (providerId === llamaVulkan.SOURCE_ID) {
    if (beholdd.status().ownership === 'app') await beholdd.stop();
    // The key belongs only to this app-owned process lifetime. PreparedProviderConnection carries
    // it directly to the request; never persist it or churn the provider registry on each turn.
    return llamaVulkan.start();
  }

  if (llamaVulkan.status().ownership === 'app') await llamaVulkan.stop();
  if (providerId === llamaVulkan.BUNDLED_BEHOLDD_SOURCE_ID) {
    const state = await beholdd.start({});
    if (!state.ready) throw new Error('beholdd (bundled CPU) did not become ready');
  }
});

// Where the projects root is remembered. The projects themselves live wherever it points,
// which is usually ~/.antimatter/snitch but is just as happily an existing Snitch checkout.
snitch.useConfigPath(join(app.getPath('userData'), 'snitch.json'));
modelProfiles.useConfigPath(join(app.getPath('userData'), 'model-profiles.json'));
modelChoice.useConfigPath(join(app.getPath('userData'), 'model.json'));
carbon.useRoot(join(homedir(), '.antimatter', 'carbons'));
carbon.migratePermissions();
transcriptCache.useRoot(join(homedir(), '.antimatter', 'transcripts'));
transcriptCache.migratePermissions();

const send = (channel: string, payload: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
};

/**
 * The recovery shell: the fallback surface the window becomes when the normal UI is down. It is
 * a real agent running on the same MCP tools as chat — a renderer crash, a page that failed to
 * load, or the tray can hand the window over to it, type a line, and repair the app from inside
 * the window that broke. The shell and its state live in this process (see recovery/), so they
 * survive the renderer dying and even an in-process reload.
 *
 * Wired here rather than in recovery/wire.ts because it is the one place that owns the app's
 * windows, updater and providers.
 */
const { shell: recoveryShell } = wireRecovery(
  {
    send,
    window: () => mainWindow,
    backToApp: (window) => loadAppInto(window),
    relaunchApplication: () => {
      const target = updates.restartTarget(process.argv.slice(1));
      if (target) {
        void relaunchAfterExit(target, process.env)
          .then(quitApplication)
          .catch((error) => console.error('[updates] recovery relaunch helper failed:', error));
      }
    },
  },
  providerManager
);
recoveryShell.onChange((state) => send('recovery:state', state));

/**
 * The Model Hub: Hugging Face search, resumable verified downloads into the Hub cache, and
 * registration of each finished model with the engines that can run it (see hub/engines.ts).
 */
const hub = new HubService({
  userData: app.getPath('userData'),
  appVersion: app.getVersion(),
  secrets: {
    available: () => safeStorage.isEncryptionAvailable(),
    seal: (value) => safeStorage.encryptString(value).toString('base64'),
    open: (sealed) => safeStorage.decryptString(Buffer.from(sealed, 'base64')),
  },
  send,
  sources: () => sourceStore.list(),
  saveSource: (source) => {
    providerManager.addConfig(sourceStore.save(source));
  },
  sourceBusy: (id) => providerManager.busy(id),
  probe: (baseUrl, apiKey) => probeSource(baseUrl, apiKey),
  beholdd: {
    basePath: () => beholdd.resolveDefaultConfig(),
    port: () => beholdd.status().port ?? beholdd.DEFAULT_PORT,
    status: () => beholdd.inspectStatus(),
    restart: (target) => beholdd.restart(target),
  },
});
beholdd.usePreparedConfig(() => hub.registrar.prepareStart());

/**
 * Updates from exec-lich's builds share: buildd's latest.json, installed through the release's own
 * install.sh (or by replacing the AppImage), then relaunched once all inference and self-edits are
 * idle. The update service owns verification; this process owns the safe-to-exit decision.
 */
let automaticRestartCoordinator: AutomaticRestartCoordinator | null = null;
const updates = new UpdateService({
  userData: app.getPath('userData'),
  cacheRoot: join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'antimatter', 'updates'),
  detect: () =>
    detectInstallation({
      isPackaged: app.isPackaged,
      execPath: process.execPath,
      version: app.getVersion(),
      env: process.env,
      uid: process.getuid?.() ?? -1,
      home: homedir(),
    }),
  env: process.env,
  uid: process.getuid?.() ?? -1,
  send: (state) => send('updates:state', state),
  onAutomaticReady: () => automaticRestartCoordinator?.offer(),
});

let automaticRestartCommitting = false;

/** Refuse new work during the tiny spawn-acknowledgement window before a committed restart. */
function assertNotCommittingAutomaticRestart(): void {
  if (automaticRestartCommitting) {
    throw new Error('Antimatter is restarting into an installed update; wait for the new window.');
  }
}

/** Work whose process-local result would be lost if an automatic update exited right now. */
function updateRestartBlockers(): string[] {
  const orchestration = orchestrator.snapshot();
  return automaticRestartBlockers({
    chatTurns: runningTurns.size,
    providerBusy: providerManager.anyBusy(),
    agentRunnerBusy: agentRunner.busy(),
    runningAgentTasks: taskQueue.counts().running,
    orchestratorActive: orchestration.active,
    orchestratorRuns: orchestration.running.length,
    orchestratorRetries: orchestration.retrying.length,
    recoveryBusy: recoveryShell.state().busy,
    liveTerminals: terminal.list().filter((session) => session.exit === null).length,
    environmentRun: envExec.current()?.exit === null,
    debuggerActive: envDebug.state().phase !== 'stopped',
    editBusy: editLock.busy(),
  });
}

interface PendingRestartPreparation {
  requestId: string;
  sender: Electron.WebContents;
  finish(blockers: string[]): void;
}

let pendingRestartPreparation: PendingRestartPreparation | null = null;
const RENDERER_RESTART_PREPARE_TIMEOUT_MS = 5_000;

/** Ask the exact renderer we intend to close to save conversations and disclose dirty buffers. */
function prepareRendererForUpdate(version: string): Promise<RendererRestartPreparation> {
  const unavailable = (blocker: string): RendererRestartPreparation => ({ blockers: [blocker], release: () => {} });
  const window = mainWindow;
  if (!window || window.isDestroyed() || isRecoveryPage(window)) {
    return Promise.resolve(unavailable('The main window is not ready to preserve its state.'));
  }
  const sender = window.webContents;
  if (sender.isDestroyed()) return Promise.resolve(unavailable('The main window renderer is not available.'));

  // The coordinator serializes requests. Resolve defensively if a renderer navigation somehow
  // replaced an older request before its timeout fired.
  pendingRestartPreparation?.finish(['The main window changed while preparing to restart.']);
  return new Promise((resolvePreparation) => {
    const requestId = randomUUID();
    let settled = false;
    let released = false;
    const timer = setTimeout(() => finish(['The main window did not confirm saved state in time.']), RENDERER_RESTART_PREPARE_TIMEOUT_MS);
    timer.unref?.();
    const release = () => {
      if (released) return;
      released = true;
      try {
        if (!sender.isDestroyed()) sender.send('updates:restart-released', { requestId });
      } catch (error) {
        console.error('[updates] could not release the renderer restart hold:', error);
      }
    };
    const finish = (blockers: string[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pendingRestartPreparation?.requestId === requestId) pendingRestartPreparation = null;
      resolvePreparation({ blockers, release });
    };
    pendingRestartPreparation = { requestId, sender, finish };
    try {
      sender.send('updates:prepare-restart', { requestId, version });
    } catch (error) {
      finish([`The main window could not prepare for restart: ${(error as Error).message}`]);
    }
  });
}

/** Resolve a preparation immediately; the coordinator will release its renderer hold in finally. */
function cancelPendingRendererPreparation(reason: string): void {
  pendingRestartPreparation?.finish([reason]);
}

automaticRestartCoordinator = new AutomaticRestartCoordinator({
  state: () => updates.state(),
  blockers: updateRestartBlockers,
  prepareRenderer: prepareRendererForUpdate,
  target: () => updates.restartTarget(process.argv.slice(1)),
  claim: (version) => updates.claimAutomaticRestart(version),
  beginCommit: () => {
    automaticRestartCommitting = true;
  },
  endCommit: () => {
    automaticRestartCommitting = false;
  },
  relaunch: (target) => relaunchAfterExit(target, process.env),
  quit: () => {
    console.log(`[updates] ${updates.state().readyVersion} is installed; restarting the idle application`);
    quitApplication();
  },
  report: (state) => {
    updates.setAutomaticRestartState(state);
  },
  log: (message, error) => console.error(message, error),
});

const recoveryPageName = 'recovery.html';

/** Where the recovery page lives: a separate, dependency-light entry that loads even when the
 * main renderer bundle is the thing that broke (dev: served beside index.html by Vite). */
function recoveryPageUrl(): string {
  if (process.env.VITE_DEV_SERVER_URL) {
    const base = process.env.VITE_DEV_SERVER_URL.endsWith('/')
      ? process.env.VITE_DEV_SERVER_URL
      : `${process.env.VITE_DEV_SERVER_URL}/`;
    return new URL(recoveryPageName, base).toString();
  }
  return join(__dirname, '../renderer', recoveryPageName);
}

/** True when the window is already showing the recovery page, so a crash cannot re-engage it. */
function isRecoveryPage(window: BrowserWindow): boolean {
  return window.webContents.getURL().endsWith(recoveryPageName);
}

/** Loads the app's own page back into a window: a repair is done, or the shell was left. */
async function loadAppInto(window: BrowserWindow): Promise<void> {
  if (process.env.VITE_DEV_SERVER_URL) {
    await window.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    await window.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

/**
 * Hands the window over to the recovery shell. Called from a crash, a page that failed to load,
 * or the tray. The window is shown first (created if the renderer died with it), and the page is
 * only loaded once per engagement — later crashes just push the latest state into the page.
 */
async function engageRecovery(trigger: RecoveryTrigger): Promise<void> {
  recoveryShell.show(trigger);
  if (!mainWindow || mainWindow.isDestroyed()) {
    try {
      await createWindow();
    } catch (error) {
      console.error('[recovery] could not create a window to hold the shell:', error);
      return;
    }
  }
  const window = mainWindow;
  if (!window || window.isDestroyed()) return;
  if (!isRecoveryPage(window)) {
    if (process.env.VITE_DEV_SERVER_URL) await window.loadURL(recoveryPageUrl());
    else await window.loadFile(recoveryPageUrl());
  }
  if (window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function createWindow() {
  const window = new BrowserWindow({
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
  mainWindow = window;

  // A live interactive turn belongs to this renderer: it owns the visible response row and any
  // approval prompt. If that renderer reloads or crashes, continuing would strand approvals and
  // let a replacement UI mistake the run for restorable history. Ordinary window close only
  // hides the window, so it deliberately does not take this path.
  let rendererLoaded = false;
  window.webContents.on('did-finish-load', () => {
    rendererLoaded = true;
  });
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (rendererLoaded && isMainFrame && !isInPlace) {
      // A native child view outlives the DOM that positioned it. Tear it down before a reload,
      // recovery navigation or renderer replacement can leave a remote page covering the new UI.
      pane.close();
      abortInteractiveTurns();
    }
    if (isMainFrame && !isInPlace) rendererLoaded = false;
  });
  // A dead or failing renderer is precisely what the recovery shell exists for: abort any turn
  // that belonged to the old page (the replacement cannot inherit its approvals), then hand the
  // window over to the shell so it can repair whatever broke and bring the app back.
  window.webContents.on('render-process-gone', (_event, details) => {
    pane.close();
    abortInteractiveTurns();
    void engageRecovery({
      kind: 'render-process-gone',
      detail: `${details.reason} (exit ${details.exitCode})`,
      at: Date.now(),
    });
  });
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    // ERR_ABORTED (-3) is a normal stop — a reload cancelled, a navigation replaced — not a
    // failure, and engaging the shell for it would bounce the very page trying to load once.
    if (!isMainFrame || errorCode === -3) return;
    // The recovery page itself failing is its own problem; do not engage on top of it.
    if (isRecoveryPage(window)) return;
    void engageRecovery({
      kind: 'did-fail-load',
      detail: `${errorDescription} (${errorCode})`,
      at: Date.now(),
    });
  });
  window.webContents.on('destroyed', () => {
    pane.close();
    abortInteractiveTurns();
  });

  // Developer tools keyboard shortcuts
  window.webContents.on('before-input-event', (event, input) => {
    // F12 or Ctrl+Shift+I to open developer tools
    if (input.key === 'F12' || (input.control && input.shift && input.key === 'I')) {
      event.preventDefault();
      window.webContents.toggleDevTools();
    }
    // Alt+Shift+D or Ctrl+Shift+J to open console
    if ((input.alt && input.shift && input.key === 'D') || (input.control && input.shift && input.key === 'J')) {
      event.preventDefault();
      window.webContents.openDevTools({ mode: 'bottom' });
    }
  });

  window.webContents.setWindowOpenHandler((details) => {
    if (isAllowedExternalUrl(details.url)) {
      void shell.openExternal(details.url).catch((error) =>
        console.error(`[window] could not open external URL ${details.url}:`, error)
      );
    }
    return { action: 'deny' };
  });

  // Closing a desktop chat window backgrounds the application. The tray's Quit action is the
  // explicit boundary that tears down agents, terminals, MCP servers and our Beholdd child.
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    hideWindowWithPreviewCleanup({
      closePage: () => pane.close(),
      clearRenderer: () => send('preview:dismissed', null),
      hideWindow: () => window.hide(),
    });
  });

  window.on('closed', () => {
    // The preview page is a child of this window; leaving it alive would strand a renderer
    // process behind a window that no longer exists.
    pane.close();
    if (mainWindow === window) mainWindow = null;
  });

  await loadAppInto(window);
}

let aboutWindow: BrowserWindow | null = null;

function createAboutWindow() {
  console.log('[about] creating window...');
  
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    console.log('[about] window already exists, focusing...');
    aboutWindow.focus();
    return;
  }
  
  const window = new BrowserWindow({
    width: 600,
    height: 500,
    title: 'About Antimatter',
    backgroundColor: '#141414',
    autoHideMenuBar: true,
    resizable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
    },
  });
  
  aboutWindow = window;
  
  // Developer tools keyboard shortcuts
  window.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key === 'I')) {
      event.preventDefault();
      window.webContents.toggleDevTools();
    }
  });
  
  window.on('closed', () => {
    console.log('[about] window closed');
    if (aboutWindow === window) aboutWindow = null;
  });
  
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('[about] failed to load:', errorCode, errorDescription);
  });
  
  if (process.env.VITE_DEV_SERVER_URL) {
    const url = `${process.env.VITE_DEV_SERVER_URL}about.html`;
    console.log('[about] loading URL:', url);
    void window.loadURL(url);
  } else {
    // Vite emits every renderer entry beneath dist-electron/renderer, beside the bundled main
    // process. Source paths do not exist in an installed AppImage.
    const path = join(__dirname, '../renderer/about.html');
    console.log('[about] loading file:', path);
    void window.loadFile(path).catch((err) => console.error('[about] loadFile error:', err));
  }
}

function showMainWindow(): void {
  if (!desktopReady) return;
  const window = mainWindow;
  if (!window || window.isDestroyed()) {
    void createWindow().catch((error) => console.error('[window] could not create the main window:', error));
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** The explicit exit: tears down agents, terminals, MCP servers and the Beholdd child (see will-quit). */
function quitApplication(): void {
  quitting = true;
  app.quit();
}

function createTray(): void {
  if (tray) return;

  // nativeImage does not decode SVG data URLs on Linux, so keep the tiny 36px atom as PNG data.
  const iconData =
    'iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAABYElEQVR4nO2Xwa3CMAyGMwJHWAGJjWAGNuDKHg8JBJO8Oz3CoSd2gBQ/VXKfLGMcG6Ulh/5SJBR+x5+cNnVCGDVqQAFADQARAC4G7xW9dR8gE5D1FLzPN95JTqCUfgBglzLlgql4VZQqcF/D5s45gGjySOanCsyM+CKFzA20ZP/x6rWqmGfZJ9CKzC+UCi2GAqpx8GdDUkP8WYGiktSraEj5FsRShU/VeEAs506nexuzuW3n7cD4hyPeBCRJPHcQ5Hdz2wKO9vfcs0YKhgftcX4trHViMP9QAHAU/Gtc68BBTdVJVQ6rw2G68VIlT66igfiWHZQtOypbdhL83Zbt2bx+NgkLwdce6uB/7R/h9bW/O+KTPBSsjINRACvj00GAivu4iv2Qo/1YDQIUCmnQaAs7Uyo0Jb7sLeyZJWscTT73VYaUJqiUdngVUpUFJpR4USTJuqv01eC99HaVHjVK0R+wph+HkItSkQAAAABJRU5ErkJggg==';
  const icon = nativeImage
    .createFromDataURL(`data:image/png;base64,${iconData}`)
    .resize({ width: 18, height: 18 });
  if (process.platform === 'darwin') icon.setTemplateImage(true);

  tray = new Tray(icon);
  tray.setToolTip('Antimatter');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Antimatter', click: showMainWindow },
      {
        label: 'Recovery shell',
        click: () =>
          void engageRecovery({
            kind: 'requested',
            detail: 'opened from the tray',
            at: Date.now(),
          }),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: quitApplication,
      },
    ])
  );
  tray.on('click', showMainWindow);
}

// Inference source IPC handlers
ipcMain.handle('providers:list', () => sourceStore.listPublic());

ipcMain.handle('providers:add', (_event, input: unknown) => {
  const source = validateNewSource(input, new Set(sourceStore.listPublic().map((entry) => entry.id)));
  // A refresh replaces the model list with what the server reports, which never includes the
  // downloaded models registered on it by path; those are carried over rather than silently lost.
  const saved = sourceStore.save(hub.withRegisteredModels(source));
  providerManager.addConfig(saved);
  // A source that was just added may be the one that can see, and a source that was just
  // re-probed may have had a projector loaded since. Either way what was learned is now stale.
  eyes.forget();
  return sourceStore.publicSource(saved);
});

ipcMain.handle('providers:delete', (_event, id: string) => {
  providerManager.removeProvider(id);
  sourceStore.remove(id);
  eyes.forget();
  return true;
});

ipcMain.handle('providers:credential-replace', (_event, input: unknown) => {
  assertNotCommittingAutomaticRestart();
  const { id, apiKey } = validateCredentialUpdate(input);
  const saved = sourceStore.replaceCredential(id, apiKey);
  if (!saved) throw new Error(`Inference source "${id}" is not configured.`);
  providerManager.addConfig(saved);
  send('providers:changed', { at: Date.now() });
  return sourceStore.publicSource(saved);
});

/**
 * Source-scoped catalog edits resolve the source here, where its credential lives. The renderer
 * supplies only an id and model metadata; returning the public allowlisted DTO keeps keys from
 * crossing IPC in either direction.
 */
const mutateModelCatalog = (
  sourceId: string,
  mutate: (source: InferenceSource) => InferenceSource
) => {
  assertNotCommittingAutomaticRestart();
  const source = sourceStore.find(sourceId);
  if (!source) throw new Error(`Inference source "${sourceId}" is not configured.`);
  const saved = sourceStore.save(mutate(source));
  providerManager.addConfig(saved);
  eyes.forget();
  return sourceStore.publicSource(saved);
};

ipcMain.handle('providers:model-declare', (_event, sourceId: string, model: ModelDeclaration) => {
  const updated = mutateModelCatalog(sourceId, (source) => modelCatalog.declareModel(source, model));
  send('providers:changed', { at: Date.now() });
  return updated;
});

ipcMain.handle(
  'providers:model-update',
  (_event, sourceId: string, modelId: string, patch: ModelMetadataPatch) => {
    const updated = mutateModelCatalog(sourceId, (source) =>
      modelCatalog.updateModelMetadata(source, modelId, patch)
    );
    send('providers:changed', { at: Date.now() });
    return updated;
  }
);

ipcMain.handle('providers:model-remove', (_event, sourceId: string, modelId: string) => {
  const updated = mutateModelCatalog(sourceId, (source) => modelCatalog.removeDeclaredModel(source, modelId));
  modelProfiles.setOverride(sourceId, modelId, null);
  const choice = modelChoice.read();
  if (choice?.providerId === sourceId && choice.modelId === modelId) {
    const replacement = updated.models[0]?.id;
    if (replacement) modelChoice.save({ providerId: sourceId, modelId: replacement });
    else modelChoice.clear();
  }
  send('providers:changed', { at: Date.now() });
  return updated;
});

ipcMain.handle(
  'providers:probe',
  (_event, input: unknown) => {
    const options = validateProbeInput(input);
    return probeSource(options.baseUrl, options.apiKey, options.protocol);
  }
);

/** Uses the stored endpoint and credential, neither of which the renderer can substitute. */
const inspectStoredSource = async (id: string, persist: boolean) => {
  const source = sourceStore.find(id);
  if (!source) throw new Error(`Inference source "${id}" is not configured.`);
  const result = await refreshSource(source, persist, {
    probe: probeSource,
    save: (next) => sourceStore.save(hub.withRegisteredModels(next)),
  });
  if (result.saved) {
    providerManager.addConfig(result.saved);
    eyes.forget();
  }
  return result.probe;
};

ipcMain.handle('providers:test', (_event, id: string) => inspectStoredSource(id, false));
ipcMain.handle('providers:refresh', (_event, id: string) => inspectStoredSource(id, true));

ipcMain.handle('providers:storeInfo', () => ({
  path: sourceStore.storeLocation(),
  encrypted: sourceStore.keysAreEncrypted(),
}));

/**
 * The source/model inherited by an unpinned agent. Seed it from the durable picker choice so a
 * scheduled run before the first chat turn still uses what the window opened on.
 */
const lastUsed = createLastUsedModel(modelChoice.read());

// The model chat opens on, remembered once per install rather than once per renderer origin.
ipcMain.handle('model:get', () => modelChoice.read());
ipcMain.handle('model:set', async (_event, providerId: string, modelId: string) => {
  assertNotCommittingAutomaticRestart();
  // Selecting the compatibility source starts only its lightweight router. Its preset keeps the
  // checkpoint unloaded until the first completion, while selecting anything else retires it.
  await providerManager.prepare(providerId);
  const saved = modelChoice.save({ providerId, modelId });
  lastUsed.select(saved.providerId, saved.modelId);
  return saved;
});

/**
 * The window and output ceiling for one model. The server's own reported context — captured by
 * the probe when the source was added — is the authority; everything else is a fallback the UI
 * labels as such.
 */
function profileFor(providerId: string, modelId: string) {
  const source = providerManager.listProviders().find((entry) => entry.id === providerId);
  const reported = source?.models.find((model) => model.id === modelId)?.contextWindow ?? null;
  return modelProfiles.resolve({ providerId, modelId, serverContextTokens: reported });
}

ipcMain.handle('profiles:get', (_event, providerId: string, modelId: string) => profileFor(providerId, modelId));
ipcMain.handle('profiles:set', (_event, providerId: string, modelId: string, patch: modelProfiles.ProfileOverride | null) => {
  modelProfiles.setOverride(providerId, modelId, patch);
  return profileFor(providerId, modelId);
});
ipcMain.handle('profiles:storeInfo', () => ({ path: modelProfiles.storeLocation() }));

// Chat IPC handlers
ipcMain.handle('chat:complete', async (_event, request: ChatRequest) => {
  assertNotCommittingAutomaticRestart();
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);
  return provider.chat(request);
});

/**
 * Folds the messages falling out of the window into a paragraph the model can still use.
 *
 * A summary costs a whole completion, which on a slow local model is not free — so it is a
 * per-model setting, and a failure is never fatal: the turn continues with the plain marker,
 * because losing the tail of a conversation is worse than losing its middle.
 */
async function summarizeDropped(
  provider: { chat(request: ChatRequest, signal?: AbortSignal): Promise<string> },
  profile: ReturnType<typeof profileFor>,
  dropped: ChatRequest['messages'],
  signal?: AbortSignal
): Promise<string | undefined> {
  // Previous summaries contain the highest-density retained facts. Put them before a very large
  // dropped tool result so the 24k safety cap can never cut them off before consolidation.
  const prioritized = [
    ...dropped.filter(isCompactionNotice),
    ...dropped.filter((message) => !isCompactionNotice(message)),
  ];
  const transcript = prioritized
    .map((message) => `${message.role}: ${message.content}`)
    .join('\n\n')
    .slice(0, 24_000);
  if (!transcript.trim()) return undefined;

  try {
    const summary = await provider.chat(
      {
        messages: [
          {
            id: 'compaction',
            role: 'user',
            content:
              `Summarize this earlier part of a conversation so it can replace the original and ` +
              `still be worked from. Keep decisions, file names, identifiers, and anything left ` +
              `unfinished. Drop pleasantries. Write prose, no preamble.\n\n${transcript}`,
          },
        ],
        model: profile.modelId,
        providerId: '',
        maxTokens: Math.min(512, profile.maxOutputTokens),
        useTools: false,
      },
      signal
    );
    return summary.trim() || undefined;
  } catch (error) {
    if (signal?.aborted) throw error;
    console.error('[context] could not summarize the dropped messages:', error);
    return undefined;
  }
}

interface PendingApproval {
  runId: string;
  settle(approved: boolean): void;
}

/** Approvals in flight, keyed by a run-scoped id rather than a provider-owned call id. */
const pendingApprovals = new Map<string, PendingApproval>();

function askPermission(
  payload: Record<string, unknown> & { callId: string; approvalId?: string; runId?: string },
  signal?: AbortSignal
): Promise<boolean> {
  const runId = payload.runId ?? String(payload.requestId ?? 'unknown-run');
  const approvalId = payload.approvalId ?? `${runId}:${payload.callId}`;

  return new Promise((resolve) => {
    let settled = false;
    const onAbort = () => finish(false);
    const finish = (approved: boolean) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      if (pendingApprovals.get(approvalId)?.settle === finish) pendingApprovals.delete(approvalId);
      resolve(approved);
    };

    // A broken provider should not be able to strand an older prompt by reusing its call id.
    pendingApprovals.get(approvalId)?.settle(false);
    pendingApprovals.set(approvalId, { runId, settle: finish });
    if (signal?.aborted) finish(false);
    else {
      signal?.addEventListener('abort', onAbort, { once: true });
      send('tools:approval-request', { ...payload, approvalId });
    }
  });
}

function settleApprovalsForRun(runId: string): void {
  for (const pending of [...pendingApprovals.values()]) {
    if (pending.runId === runId) pending.settle(false);
  }
}

ipcMain.handle('tools:approve', (_event, approvalId: string, approved: boolean) => {
  const pending = pendingApprovals.get(approvalId);
  pending?.settle(approved);
  return !!pending;
});

/**
 * Turns in flight, so one can be stopped.
 *
 * A local model can spend a long time on a turn you have already changed your mind about, and
 * until now the only way out was reloading the window. Aborting is carried all the way into the
 * fetch, so stopping also closes the connection rather than leaving the server generating tokens
 * nobody will read.
 */
const runningTurns = new Map<string, AbortController>();
const activeThreads = new ActiveTurns();
const RENDERER_LOST_ABORT = 'antimatter:renderer-lost';

/** A replacement renderer cannot safely inherit another renderer's prompts or stream sinks. */
function abortInteractiveTurns(): void {
  for (const controller of runningTurns.values()) controller.abort(RENDERER_LOST_ABORT);
}
interface RunningTurnCarbon {
  carbonKey: string;
  model: string;
  /** Visible assistant text accumulated so far. */
  partial: string;
  /** Prefix already written before tool entries, so shutdown never duplicates it. */
  flushedContentLength: number;
}

/** Carbon state for each live turn, so an orderly app exit can preserve interrupted work. */
const runningTurnCarbons = new Map<string, RunningTurnCarbon>();

/**
 * Messages typed while a turn is running.
 *
 * One per run: a second steer replaces the first rather than queueing behind it, because the
 * thing you type while watching a model work is a correction, and the older correction is the
 * one you have already changed your mind about.
 */
interface Steer {
  queued: string | null;
  /** Cuts the current stream short so the note lands now rather than at the next boundary. */
  interrupt: AbortController;
  wantsNow: boolean;
}
const steering = new Map<string, Steer>();

ipcMain.handle('chat:cancel', (_event, runId: string) => {
  const controller = runningTurns.get(runId);
  controller?.abort();
  return !!controller;
});

/** Queue a note for the next boundary, or cut in immediately when `now` is set. */
ipcMain.handle('chat:steer', (_event, runId: string, text: string, now: boolean) => {
  const steer = steering.get(runId);
  if (!steer || !text.trim()) return false;

  steer.queued = text.trim();
  steer.wantsNow = !!now;
  if (now) steer.interrupt.abort();
  return true;
});

ipcMain.handle('chat:steer-cancel', (_event, runId: string) => {
  const steer = steering.get(runId);
  if (!steer) return false;
  steer.queued = null;
  steer.wantsNow = false;
  return true;
});

/** The facts a turn needs about its own surroundings, read fresh rather than trusted from the renderer. */
const situation = (
  mode: AccessMode,
  tools: string[],
  workspace: string,
  workspaceConfirmed: boolean,
  maxOutputTokens: number
): Situation => ({
  workspace,
  workspaceConfirmed,
  mode,
  tools,
  maxOutputTokens,
});

ipcMain.handle('chat:stream', async (_event, request: ChatRequest) => {
  assertNotCommittingAutomaticRestart();
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);
  lastUsed.select(request.providerId, request.model);

  const runId = request.requestId ?? randomUUID();
  const mode: AccessMode = request.accessMode ?? 'ask';

  // The window is the model's, not the app's. Fit the conversation to it on every turn, which
  // is what makes it a rolling window rather than a truncation that happened once.
  const profile = profileFor(request.providerId, request.model);
  const useTools = request.useTools !== false;
  const workspace = mcpStore.workspace();
  const workspaceConfirmed = mcpStore.workspaceConfirmed();

  // Pick up where the last turn left off, tool results and all, when this is the same thread
  // carrying on. Otherwise the conversation is what the renderer sent.
  const resumed = transcriptCache.resume(request.threadId, request.messages);
  const conversation = resumed ?? request.messages;
  const carbonKey = request.threadId ?? runId;
  const source = providerManager.listProviders().find((entry) => entry.id === request.providerId);
  const sourceName = source?.name ?? request.providerId;
  const asked = request.messages[request.messages.length - 1];
  const responseAlias = request.responseMessageId ?? request.requestId ?? runId;
  const visibleAliases = [
    ...request.messages.map((message) => message.id),
    responseAlias,
  ];

  if (runningTurns.has(runId)) throw new Error('This turn is already running.');
  activeThreads.begin(carbonKey, runId);
  const controller = new AbortController();
  runningTurns.set(runId, controller);
  const steer: Steer = { queued: null, interrupt: new AbortController(), wantsNow: false };
  steering.set(runId, steer);
  let runtime: mcp.WorkspaceRuntime | null = null;
  let delegated: delegation.Delegation | null = null;
  let partialTranscript: Message[] | null = [...conversation];
  let streamedContent = '';
  const rememberInteractiveTranscript = (messages: Message[]): void =>
    transcriptCache.remember(carbonKey, messages, visibleAliases, [[responseAlias, streamedContent]]);
  // Text and tool progress travel over separate IPC channels. Anchor each tool occurrence to
  // the amount of assistant text already emitted the first time we see it, then reuse that
  // anchor for pending/running/completed updates so the renderer can rebuild true chronology.
  const toolContentOffsets = new Map<string, number>();
  const positionToolActivity = (activity: ToolActivity) => {
    const key = activity.activityId ?? activity.callId;
    let contentOffset = toolContentOffsets.get(key);
    if (contentOffset === undefined) {
      contentOffset = streamedContent.length;
      toolContentOffsets.set(key, contentOffset);
    }
    return { ...activity, contentOffset };
  };
  runningTurnCarbons.set(runId, { carbonKey, model: request.model, partial: '', flushedContentLength: 0 });
  const addCarbon = (entry: carbon.CarbonEntry): void =>
    carbon.add(carbonKey, { ...entry, runId, model: request.model });
  const noteCarbon = (body: string): void => addCarbon({ kind: 'note', label: 'note', body });
  let carbonAssistantEntries = 0;
  const flushCarbonText = (label = 'assistant'): boolean => {
    const progress = runningTurnCarbons.get(runId);
    if (!progress) return false;
    const body = progress.partial.slice(progress.flushedContentLength);
    progress.flushedContentLength = progress.partial.length;
    if (!body.trim()) return false;
    addCarbon({ kind: 'assistant', label, body });
    carbonAssistantEntries += 1;
    return true;
  };
  let carbonTurnStarted = false;
  let dispatchedAt = 0;
  const beginCarbonTurn = (compacted: number, systemPrompt?: string): void => {
    if (carbonTurnStarted) return;
    const record = carbon.ensure({
      threadId: carbonKey,
      model: request.model,
      sourceName,
      sourceUrl: carbon.publicEndpoint(source?.baseUrl ?? ''),
      workspace,
      accessMode: mode,
      contextTokens: profile.contextTokens,
      compacted,
    });
    send('chat:carbon', { threadId: carbonKey, id: record.id, path: record.path });
    if (request.messages.length === 1 && systemPrompt) {
      addCarbon({ kind: 'system', label: 'system', body: systemPrompt });
    }
    if (asked) addCarbon({ kind: 'user', label: 'user', body: asked.content ?? '' });
    if (compacted > 0) {
      noteCarbon(`Context compaction folded ${compacted} earlier message(s) before this run.`);
    }
    carbonTurnStarted = true;
  };

  try {
    runtime = useTools ? await mcp.createWorkspaceRuntime(workspace, controller.signal) : null;
    // Showing and seeing. `runtime` stays the workspace runtime, because it is what the turn
    // shuts down; this is the toolset layered on top of it. Wrapped inside the agent tools
    // rather than outside, so an agent this turn starts inherits a runtime that can already
    // take a screenshot and look at it.
    const seeing: ToolRuntime | null = runtime
      ? withPreview(runtime, {
          workspace,
          workspaceConfirmed,
          show: (item) => send('preview:show', { ...item, threadId: carbonKey }),
          eyes: () => eyes.resolve(providerManager.listProviders()),
        })
      : null;
    // The conversation's model can start agents and carry on while they work; the turn waits for
    // them before it ends. Their approval prompts come here, because this is where someone is
    // watching, and the turn's own permissions bound theirs.
    delegated =
      seeing && routing.enabled()
        ? delegation.withAgents(seeing, {
            messageId: runId,
            threadId: carbonKey,
            workspace,
            workspaceConfirmed,
            mode,
            requestApproval: (activity, signal) =>
              askPermission({ ...positionToolActivity({ ...activity, runId }), requestId: runId, runId }, signal),
            report: (activity) =>
              send('tools:activity', { ...positionToolActivity({ ...activity, runId }), requestId: runId }),
          })
        : null;
    const tools: ToolRuntime | null = delegated?.runtime ?? seeing;
    const enabledTools = tools?.enabledTools() ?? [];
    const toolDefinitions = buildToolset(enabledTools).definitions;
    const toolNames = enabledTools.map((entry) => entry.tool.name);
    const budget = promptBudget(profile, toolDefinitions);

  /**
   * One system message, at the front, saying where the model is and that its tools are real.
   * A caller that brought its own brief — the floating assistant does — keeps it; the two are
   * joined rather than one replacing the other.
   */
  // Only the caller owns this brief. A resumed transcript already contains Antimatter's previous
  // grounding; feeding that back through withSituation would nest another full system prompt on
  // every turn.
  const own = mergeInstructions(
    profile.instructions,
    request.messages.find((message) => message.role === 'system')?.content
  );
  const grounded: Message[] = [
    {
      id: 'system',
      role: 'system',
      content: withSituation(own, situation(mode, toolNames, workspace, workspaceConfirmed, profile.maxOutputTokens)),
    },
    ...conversation.filter((message) => message.role !== 'system'),
  ];

  const initialFit = fitToBudget(grounded, budget);
  let fit = initialFit;
  let messages = initialFit.messages;
  let initiallySummarized = false;
  if (initialFit.compacted > 0) {
    // Fold previous compaction summaries into the replacement too. Otherwise bounding the notice
    // prefix would keep the new summary but silently discard facts preserved by the old one.
    const summaryInput = [
      ...initialFit.dropped,
      ...initialFit.messages.filter(isCompactionNotice),
    ].filter((message, index, all) => all.findIndex((candidate) => candidate.id === message.id) === index);
    const summary =
      profile.compaction === 'summarize'
        ? await summarizeDropped(provider, profile, summaryInput, controller.signal)
        : undefined;
    fit = fitWithCompactionNotice(grounded, budget, summary);
    messages = fit.messages;
    initiallySummarized = fit.messages.some(
      (message) => isCompactionNotice(message) && /messages, summarized\]/.test(message.content)
    );
  }
  const initialGenericCompaction = fit.messages.some(
    (message) => isCompactionNotice(message) && !/messages, summarized\]/.test(message.content)
  );
  // The line that would have answered "it says it wrote files and I cannot find them" lives in
  // the carbon header. The prompt is recorded once per conversation, after tool discovery has
  // made it the exact prompt the model will receive.
  beginCarbonTurn(fit.compacted, grounded[0].content);
  dispatchedAt = Date.now();
  noteCarbon(
    `Dispatched at ${new Date(dispatchedAt).toISOString()} to ${sourceName}; waiting for the source stream.`
  );
  let sawSourceHeartbeat = false;

  send('chat:context', {
    runId,
    modelId: request.model,
    contextTokens: profile.contextTokens,
    contextSource: profile.contextSource,
    maxOutputTokens: profile.maxOutputTokens,
    budgetTokens: fit.budgetTokens,
    estimatedTokens: fit.estimatedTokens,
    compacted: fit.compacted,
    summarized: initiallySummarized,
    overflowTokens: fit.overflowTokens,
    minimumRecentMet: fit.minimumRecentMet,
  });

    const result = await runToolLoop({
      provider,
      request: { ...request, messages, maxTokens: profile.maxOutputTokens },
      runId,
      mode,
      signal: controller.signal,
      // Interactive turns only: an unattended run's workspace comes from configuration.
      workspaceConfirmed,
      workspace,
      toolRuntime: tools ?? undefined,
      background: delegated?.background,
      // A long turn accumulates its own context; keep it inside the window between rounds.
      fit: (conversation, liveTools) => fitToBudget(conversation, promptBudget(profile, liveTools)),
      steer: {
        take: () => {
          const note = steer.queued;
          steer.queued = null;
          steer.wantsNow = false;
          return note;
        },
        pending: () => steer.queued !== null,
        get interrupt() {
          return steer.interrupt.signal;
        },
        // An AbortSignal fires once, so each round gets a fresh one to be cut short with.
        rearm: () => {
          if (steer.interrupt.signal.aborted) steer.interrupt = new AbortController();
        },
      },
      onSteer: (note) => {
        send('chat:steered', { id: runId, note, at: Date.now() });
        addCarbon({ kind: 'note', label: 'steered', body: note });
      },
      onContent: (content) => {
        streamedContent += content;
        const progress = runningTurnCarbons.get(runId);
        if (progress) progress.partial = streamedContent;
        send('chat:stream-data', { id: runId, content });
      },
      onTranscript: (messages) => {
        partialTranscript = messages;
        // Tool checkpoints are the recovery boundary. Persist them synchronously so an orderly
        // app exit cannot restore an older transcript and repeat already completed side effects.
        rememberInteractiveTranscript(messages);
      },
      onCompaction: (event) => {
        noteCarbon(
          `Rolling context compaction folded ${event.compacted} message(s) at round ${event.round + 1}; ` +
            (event.noticePersisted
              ? `${event.totalCompacted} message(s) are represented by the durable context marker.`
              : `the optional marker was omitted to preserve the current request.`)
        );
        send('chat:context', {
          runId,
          modelId: request.model,
          contextTokens: profile.contextTokens,
          contextSource: profile.contextSource,
          maxOutputTokens: profile.maxOutputTokens,
          budgetTokens: event.budgetTokens ?? promptBudget(profile, event.tools),
          estimatedTokens: event.estimatedTokens ?? 0,
          compacted: (initialGenericCompaction ? 0 : fit.compacted) + event.totalCompacted,
          summarized: initiallySummarized,
          overflowTokens: event.overflowTokens ?? 0,
          minimumRecentMet: event.minimumRecentMet ?? true,
        });
      },
      // Proof of life while nothing is being printed, which is most of a tool call on a slow model.
      // Preserve the first one in the carbon: otherwise an interrupted slow turn looks exactly
      // like a request that never reached its source.
      onAlive: () => {
        const at = Date.now();
        if (!sawSourceHeartbeat) {
          sawSourceHeartbeat = true;
          noteCarbon(
            `Source stream opened after ${Math.max(0, at - dispatchedAt)} ms; inference is active and has not produced visible output yet.`
          );
        }
        send('chat:alive', { id: runId, at });
      },
      // Holding for agents the turn started. The window says so rather than "streaming".
      onWaiting: (waiting) => {
        send('chat:waiting', { id: runId, waiting, at: Date.now() });
        if (waiting) noteCarbon('Waiting for the agents this turn started.');
      },
      // The renderer keys activity by the message it belongs to.
      onActivity: (activity: ToolActivity) => {
        const positioned = positionToolActivity(activity);
        send('tools:activity', { ...positioned, requestId: activity.runId });
        // Only the settled states: a carbon wants what a tool did, not every transition.
        if (activity.status === 'done' || activity.status === 'failed' || activity.status === 'denied') {
          // Preserve the same prose → action → prose order shown in the transcript. A tool-loop
          // round cannot emit more assistant text while its tools are executing, so settling the
          // first call at this boundary is a stable place to flush the preceding span.
          flushCarbonText();
          addCarbon(carbon.toolActivityEntry(activity));
        }
      },
      requestApproval: (activity, signal) =>
        askPermission({ ...positionToolActivity(activity), requestId: activity.runId }, signal),
      requiredTool: explicitlyRequiredTool(asked?.content ?? ''),
    });

    flushCarbonText();
    if (carbonAssistantEntries === 0) {
      addCarbon({ kind: 'assistant', label: 'assistant', body: '(no text)' });
    }
    noteCarbon(
      `${result.rounds} round(s), ${result.toolCalls} tool call(s); ended because it ${
        result.reason === 'finished'
          ? 'finished'
          : result.reason === 'stalled'
            ? 'was repeating itself'
            : result.reason === 'truncated'
              ? 'ran out of output before answering'
              : 'hit the round ceiling'
      }.`
    );

    // Keep the expanded conversation so "carry on" is a real continuation and not a fresh start
    // working from the model's own account of what it did.
    rememberInteractiveTranscript(result.transcript);

    // Say which of the three ways it ended, and what to do about it. A turn that was cut off
    // reads exactly like one that gave up unless this is spelled out.
    if (result.reason === 'limit') {
      send('chat:stream-data', {
        id: runId,
        content:
          `\n\n_Paused after ${result.rounds} rounds of tool calls — the ceiling, not the end of the job. ` +
          `Say "continue" and it picks up with every tool result from this turn still in front of it._`,
      });
    } else if (result.reason === 'truncated') {
      send('chat:stream-data', {
        id: runId,
        content:
          `\n\n_Stopped at this model's output limit before it wrote an answer. Reasoning models spend ` +
          `that budget thinking, so raise the maximum output for this model in Settings, or ask for less ` +
          `in one turn._`,
      });
    } else if (result.reason === 'stalled') {
      send('chat:stream-data', {
        id: runId,
        content:
          `\n\n_Stopped: the same tool call was repeating with no change, ${result.rounds} rounds in. ` +
          `Something it needs is not where it is looking — say what, and it can carry on._`,
      });
    }
  } catch (error) {
    if (!carbonTurnStarted) {
      // Workspace/tool startup can fail before an inference request exists. That is still a real
      // user turn worth diagnosing, so open its carbon rather than letting every note no-op.
      beginCarbonTurn(0);
      noteCarbon(`Preflight failed before dispatch to ${sourceName}.`);
    }
    if (partialTranscript) rememberInteractiveTranscript(partialTranscript);
    flushCarbonText('assistant — partial');
    // A turn the user stopped is not a failure to report as one; whatever it had already
    // written stays on screen, with a line saying why it ends there.
    if (controller.signal.aborted) {
      const rendererLost = controller.signal.reason === RENDERER_LOST_ABORT;
      noteCarbon(
        rendererLost
          ? 'Stopped because the conversation renderer reloaded or exited.'
          : 'Stopped by the user.'
      );
      send('chat:stream-data', {
        id: runId,
        content: rendererLost ? '\n\n_Stopped because the conversation view reloaded._' : '\n\n_Stopped._',
      });
      return;
    }
    noteCarbon(`Failed: ${(error as Error).message}`);
    throw error;
  } finally {
    // A turn waits for its agents, so any still out here were left by a turn that was stopped or
    // failed. Nobody is waiting for them any more.
    delegated?.stop();
    settleApprovalsForRun(runId);
    runningTurns.delete(runId);
    activeThreads.finish(carbonKey, runId);
    runningTurnCarbons.delete(runId);
    steering.delete(runId);
    await runtime?.shutdown();
  }
});

/**
 * The Symphony orchestrator (exec/directives/symphony), wired to Antimatter's own pieces:
 * WORKFLOW.md at the project root is the policy, the tracker comes from that file, and a turn
 * runs through our provider and tool loop rather than a separate agent subprocess.
 */
const workflowPath = () => {
  const explicit = process.env.ANTIMATTER_WORKFLOW_PATH?.trim();
  if (explicit) return explicit;
  const local = join(process.cwd(), 'WORKFLOW.md');
  return existsSync(local)
    ? local
    : join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'WORKFLOW.md');
};

/** Re-read on every tick, so a workflow fixed on disk recovers without a restart (§6.2). */
const loadWorkflowSnapshot = (): WorkflowSnapshot => {
  const definition = loadWorkflow(workflowPath());
  // Relative paths in the workflow resolve beside the workflow file, not beside the process.
  const config = readConfig(definition, dirname(definition.path));
  const problems = validateForDispatch(config);
  const sources = providerManager.listProviders();
  const source = config.runner.providerId
    ? sources.find((entry) => entry.id === config.runner.providerId || entry.name === config.runner.providerId)
    : sources[0];
  if (!source) {
    problems.push(
      config.runner.providerId
        ? `codex.provider "${config.runner.providerId}" is not a configured inference source`
        : 'no inference source is configured for the orchestrator'
    );
  } else if (!config.runner.model && !source.models[0]?.id) {
    problems.push(`inference source "${source.name}" has no model for the orchestrator`);
  }
  return { config, promptTemplate: definition.promptTemplate, problems };
};

/**
 * Snitch: the issue tracker, and the pipeline that turns one of its bugs into a dispatched run.
 *
 * The pipeline is registered as a tracker kind, which is the whole integration — the scheduler
 * already knows how to claim work, give it a workspace and retry it, so "fix this bug" is not a
 * second execution path, just another source of issues. Set `tracker.kind: snitch` in
 * WORKFLOW.md and the Fix button in the Snitch tool window feeds this loop.
 */
let wakeTimer: ReturnType<typeof setTimeout> | null = null;
let orchestratorAutoWakeEnabled = true;

/** A dispatch or a stage change means there is new work; poll soon rather than at the cadence. */
const wakeOrchestrator = () => {
  if (!orchestratorAutoWakeEnabled || wakeTimer) return;
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    if (!orchestratorAutoWakeEnabled || automaticRestartCommitting) return;
    // start() is idempotent and ticks on the way in; the extra tick covers the running case.
    void orchestrator
      .start()
      .then(() => orchestrator.tick())
      .catch((error: Error) => console.error('[snitch] could not wake the orchestrator:', error));
  }, 1500);
};

const pipeline = new Pipeline({
  wake: wakeOrchestrator,
  log: (event) => {
    const where = event.itemId ? ` ${event.itemId}` : '';
    console[event.level === 'error' ? 'error' : 'log'](`[snitch]${where} ${event.message}`);
    send('orchestrator:log', { ...event, issueIdentifier: event.itemId, at: Date.now() });
  },
});

registerTracker('snitch', () => pipeline);
snitch.onChange((reason) => send('snitch:changed', { reason, at: Date.now() }));

interface OrchestratorCarbonRun {
  carbonKey: string;
  model: string;
  content: string;
  flushedContentLength: number;
  seeded: boolean;
  compactionIds: Set<string>;
}

const orchestratorCarbonRuns = new Map<string, OrchestratorCarbonRun>();

const ensureOrchestratorCarbon = (issue: { id: string; identifier: string }, context: RunnerTurnContext) => {
  let state = orchestratorCarbonRuns.get(context.runId);
  if (!state) {
    const record = carbon.ensure({
      threadId: issue.id,
      model: context.model,
      sourceName: context.providerId,
      workspace: context.workspace,
      accessMode: context.accessMode,
    });
    state = {
      carbonKey: issue.id,
      model: context.model,
      content: '',
      flushedContentLength: 0,
      seeded: false,
      compactionIds: new Set(),
    };
    orchestratorCarbonRuns.set(context.runId, state);
    carbon.add(issue.id, {
      kind: 'note',
      label: 'orchestrator turn',
      body:
        `${issue.identifier}; session ${context.sessionId}; turn ${context.turn}` +
        `${context.attempt === null ? '' : `; attempt ${context.attempt}`}; access ${context.accessMode}`,
      runId: context.runId,
      model: context.model,
    });
    send('orchestrator:carbon', { issueId: issue.id, runId: context.runId, id: record.id, path: record.path });
  }
  return state;
};

const flushOrchestratorContent = (runId: string, label = 'assistant'): void => {
  const state = orchestratorCarbonRuns.get(runId);
  if (!state) return;
  const body = state.content.slice(state.flushedContentLength);
  state.flushedContentLength = state.content.length;
  if (!body.trim()) return;
  carbon.add(state.carbonKey, { kind: 'assistant', label, body, runId, model: state.model });
};

const recordOrchestratorTranscript = (
  issue: { id: string; identifier: string },
  snapshot: RunnerTranscriptSnapshot
): void => {
  const state = ensureOrchestratorCarbon(issue, snapshot);
  if (!state.seeded) {
    const seed = [
      ...(snapshot.turn === 1 ? snapshot.messages.filter((message) => message.role === 'system').slice(0, 1) : []),
      ...snapshot.messages.filter((message) => message.role === 'user').slice(-1),
    ];
    for (const message of seed) {
      carbon.add(state.carbonKey, {
        kind: message.role,
        label: message.role,
        body: message.content,
        runId: snapshot.runId,
        model: snapshot.model,
      });
    }
    state.seeded = true;
  }
  for (const message of snapshot.messages) {
    if (!isCompactionNotice(message) || state.compactionIds.has(message.id)) continue;
    state.compactionIds.add(message.id);
    carbon.add(state.carbonKey, {
      kind: 'note',
      label: 'context compaction',
      body: message.content,
      runId: snapshot.runId,
      model: snapshot.model,
    });
  }
  transcriptCache.remember(issue.id, snapshot.messages, snapshot.messages.map((message) => message.id));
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

    const profile = profileFor(chosen.id, model);
    return {
      provider,
      providerId: chosen.id,
      model,
      instructions: profile.instructions,
      maxOutputTokens: profile.maxOutputTokens,
      budgetTokens: promptBudget(profile, []),
      budgetForTools: (tools: readonly ToolDefinition[]) => promptBudget(profile, tools),
    };
  },
  onActivity: (activity) => {
    send('orchestrator:activity', { ...activity, requestId: activity.runId });
    if (activity.status === 'done' || activity.status === 'failed' || activity.status === 'denied') {
      flushOrchestratorContent(activity.runId);
      const state = orchestratorCarbonRuns.get(activity.runId);
      if (state) {
        carbon.add(state.carbonKey, {
          ...carbon.toolActivityEntry(activity),
          runId: activity.runId,
          model: state.model,
        });
      }
    }
  },
  onContent: (runId, content) => {
    const state = orchestratorCarbonRuns.get(runId);
    if (state) state.content += content;
    send('orchestrator:content', { runId, content });
  },
  // Snitch items move through their stages on the back of these; anything else ignores them.
  onTurnStart: (issue, attempt, context) => {
    ensureOrchestratorCarbon(issue, context);
    pipeline.onTurnStart(issue.id);
  },
  onTranscript: (issue, snapshot) => recordOrchestratorTranscript(issue, snapshot),
  onTurnEnd: (issue, result: RunnerTurnResult) => {
    recordOrchestratorTranscript(issue, result);
    const state = orchestratorCarbonRuns.get(result.runId);
    if (state) state.content = result.content;
    flushOrchestratorContent(result.runId, result.ok ? 'assistant' : 'assistant — partial');
    carbon.add(issue.id, {
      kind: 'note',
      label: result.cancelled ? 'orchestrator cancelled' : 'orchestrator result',
      body:
        `${result.rounds} round(s), ${result.toolCalls} tool call(s); ${result.reason}` +
        `${result.error ? `: ${result.error}` : '.'}`,
      runId: result.runId,
      model: result.model,
    });
    orchestratorCarbonRuns.delete(result.runId);
    pipeline.onTurnEnd(issue.id, result);
  },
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
  /**
   * A Snitch item is a bug in a repository that already exists, so its run happens there rather
   * than in an empty directory. Workspace cleanup only ever looks under workspace.root, so a
   * borrowed repository is never a candidate for removal.
   */
  resolveWorkspace: (issue, config) => {
    const ref = decodeIssueId(issue.id);
    if (ref) {
      try {
        const repo = snitch.readProject(ref.project).repo;
        if (repo) return { path: repo, workspaceKey: workspaceKey(issue.identifier), createdNow: false };
      } catch (error) {
        console.error(`[snitch] no repository for ${issue.identifier}:`, error);
      }
    }
    return ensureWorkspace(config.workspaceRoot, issue.identifier);
  },
  log: (event) => {
    const where = event.issueIdentifier ? ` ${event.issueIdentifier}` : '';
    console[event.level === 'error' ? 'error' : 'log'](`[symphony]${where} ${event.message}`);
    send('orchestrator:log', { ...event, at: Date.now() });
  },
});

let watchedWorkflow: string | null = null;

function watchWorkflow(): void {
  const path = workflowPath();
  if (watchedWorkflow === path) return;
  if (watchedWorkflow) unwatchFile(watchedWorkflow);
  watchedWorkflow = path;
  watchFile(path, { interval: 750 }, (current, previous) => {
    if (current.mtimeMs === previous.mtimeMs && current.size === previous.size) return;
    void orchestrator.workflowChanged().catch((error: Error) =>
      console.error('[symphony] workflow reload failed:', error)
    );
  });
}

ipcMain.handle('orchestrator:start', async () => {
  assertNotCommittingAutomaticRestart();
  orchestratorAutoWakeEnabled = true;
  await orchestrator.start();
  return orchestrator.snapshot();
});
ipcMain.handle('orchestrator:stop', async () => {
  orchestratorAutoWakeEnabled = false;
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = null;
  await orchestrator.stop();
  return orchestrator.snapshot();
});
ipcMain.handle('orchestrator:tick', async () => {
  assertNotCommittingAutomaticRestart();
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

/**
 * Agents and the task queue.
 *
 * The runner shares the chat window's provider and tool loop; what it does not share is a
 * workspace, so it works one task at a time (see agents/runner.ts). Everything the UI needs to
 * answer "who is busy, and what happened" comes out of the queue and the carbons.
 */
const agentProvider = (providerName: string | null, model: string | null) => {
  const configs = providerManager.listProviders();
  let resolved;
  try {
    resolved = resolveAgentModel(configs, providerName, model, lastUsed.read());
  } catch (error) {
    console.error(`[agents] ${(error as Error).message}`);
    // A router with no preference can still make its deterministic offline guess. An agent or
    // profile that named a source/model supplied a hard constraint, so surface its exact failure.
    if (providerName === null && model === null) return null;
    throw error;
  }

  const provider = providerManager.getProvider(resolved.source.id);
  if (!provider) throw new Error(`Inference source "${resolved.source.name}" is configured but unavailable.`);

  const profile = profileFor(resolved.source.id, resolved.model);
  return {
    provider,
    providerId: resolved.source.id,
    model: resolved.model,
    instructions: profile.instructions,
    sourceName: resolved.source.name,
    maxOutputTokens: profile.maxOutputTokens,
    budgetTokens: promptBudget(profile, []),
    budgetForTools: (tools: readonly ToolDefinition[]) => promptBudget(profile, tools),
  };
};

/**
 * A routed run's answer, delivered into the turn that gave the work away.
 *
 * It joins the same assistant row as the handoff note, so the conversation reads as one thing —
 * asked, handed over, answered — instead of stopping at the handoff with the answer visible only
 * to whoever thinks to open the carbon. The renderer routes stream text by message id and ignores
 * an id it cannot find, so a thread deleted while the agent worked costs nothing.
 */
const deliverTaskResult = (task: Task, result: agentRunner.TaskResult): void => {
  if (!task.reply) return;
  const headline = result.ending
    ? `**${result.agentName}** stopped — ${result.ending}`
    : `**${result.agentName}** finished${result.summary ? ` — ${result.summary}` : ''}`;
  const body = result.content.trim();
  send('chat:stream-data', {
    id: task.reply.messageId,
    content: `\n\n---\n\n_${headline}._\n\n${body || '_It wrote nothing._'}`,
  });
  carbon.note(task.reply.threadId, `${headline}${body ? '' : ' (no answer)'}`);
};

agentRunner.configure({
  resolveProvider: agentProvider,
  defaultWorkspace: () => mcpStore.workspace(),
  defaultWorkspaceConfirmed: () => mcpStore.workspaceConfirmed(),
  onActivity: (activity) => send('agents:activity', activity),
  onContent: (taskId, content) => send('agents:content', { taskId, content }),
  onChange: () => send('agents:changed', { at: Date.now() }),
  onResult: deliverTaskResult,
});

/** Scheduled work needs someone to notice it is due; a minute is fine for a minute-granular spec. */
const DUE_CHECK_MS = 20_000;
setInterval(() => {
  if (!automaticRestartCommitting) agentRunner.tick();
}, DUE_CHECK_MS).unref();

/**
 * The renderer says what chat is pointed at as it dispatches. Without this, an agent dispatched
 * before anyone has sent a message falls back to the first configured source, which is often one
 * that is not running.
 */
ipcMain.handle('agents:useSource', (_event, providerId: string, model: string) => {
  if (providerId && model) lastUsed.select(providerId, model);
});

ipcMain.handle('agents:list', () => agents.ensureSeeded());
ipcMain.handle('agents:save', (_event, definition: Parameters<typeof agents.save>[0]) => agents.save(definition));
ipcMain.handle('agents:remove', (_event, id: string) => agents.remove(id));
ipcMain.handle('agents:location', () => agents.location());

// Orchestration profiles: which model takes which role inside one run. Seeded on read, like
// agents, so the first window to ask is what creates them.
ipcMain.handle('profiles:list', () => {
  const all = profiles.ensureSeeded();
  return { profiles: all, selectedId: profiles.selected()?.id ?? null };
});
ipcMain.handle('profiles:select', (_event, id: string | null) => profiles.select(id)?.id ?? null);
ipcMain.handle('profiles:location', () => profiles.location());

ipcMain.handle('routing:enabled', () => routing.enabled());
ipcMain.handle('routing:set', (_event, value: boolean) => routing.setEnabled(value));

ipcMain.handle('agents:tasks', () => taskQueue.list());
ipcMain.handle('agents:counts', () => taskQueue.counts());
ipcMain.handle('agents:activity', () => {
  const names = new Map(agents.list().map((agent) => [agent.id, agent.name] as const));
  return { active: taskQueue.activity(names), busy: agentRunner.busy(), counts: taskQueue.counts() };
});

ipcMain.handle('agents:dispatch', (_event, input: NewTask) => {
  assertNotCommittingAutomaticRestart();
  const task = taskQueue.add(input);
  agentRunner.tick();
  return task;
});

/** Asks the main model who a request belongs to, then queues it for them. */
ipcMain.handle('agents:route', async (_event, text: string, workspace?: string | null) => {
  assertNotCommittingAutomaticRestart();
  agents.ensureSeeded();
  const choice = agentProvider(null, null);
  const routed = choice
    ? await router.route(text, { provider: choice.provider, providerId: choice.providerId, model: choice.model })
    : router.guess(text);
  if (!routed) return { routed: null, task: null };

  const task = taskQueue.add({
    agentId: routed.agentId,
    title: routed.title,
    prompt: text,
    source: 'router',
    workspace: workspace ?? null,
  });
  agentRunner.tick();
  return { routed, task };
});

ipcMain.handle('agents:cancelTask', (_event, taskId: string) => {
  agentRunner.stop(taskId);
  return taskQueue.list();
});
ipcMain.handle('agents:removeTask', (_event, taskId: string) => {
  taskQueue.remove(taskId);
  return taskQueue.list();
});

/** The session behind a task: its carbon, read straight off disk. */
/** A regular, non-executable file whose first block holds no NUL byte. */
function isPlainText(path: string): boolean {
  const stats = statSync(path);
  if (!stats.isFile() || (stats.mode & 0o111) !== 0) return false;
  const descriptor = openSync(path, 'r');
  try {
    const head = Buffer.alloc(Math.min(stats.size, 8192));
    readSync(descriptor, head, 0, head.length, 0);
    return !head.includes(0);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Opens a file a conversation wrote, from the list beside the transcript.
 *
 * The path came from a model's tool call, so it is held to the working directory, and only text
 * is handed to the desktop's default application: anything else, an executable especially, is
 * shown in its folder instead of being opened.
 */
ipcMain.handle('outputs:open', async (_event, path: string) => {
  const root = resolve(mcpStore.workspace());
  const target = insideWorkspace(root, String(path ?? ''));
  if (!existsSync(target)) throw new Error(`${path} is not there any more.`);
  if (!isPlainText(target)) {
    shell.showItemInFolder(target);
    return 'revealed';
  }
  const failure = await shell.openPath(target);
  if (failure) throw new Error(failure);
  return 'opened';
});

/**
 * The pixels behind a preview, for the transcript and the Preview section to draw.
 *
 * Images are fetched rather than carried: a tool result is text that goes into the conversation,
 * the carbon and the model's next prompt, and a base64 screenshot in any of those would be a
 * megabyte of noise in all three. The path in the transcript is the handle, and this turns it
 * back into an image only when something is about to display one.
 *
 * `inline` is the transcript's copy and is deliberately small — it is drawn at thumbnail size and
 * a full screenshot per row would cost more memory than the conversation it illustrates.
 */
function previewHost(sender: Electron.WebContents): BrowserWindow {
  const window = mainWindow;
  if (!window || window.isDestroyed() || sender !== window.webContents) {
    throw new Error('Preview is only available from the main Antimatter window.');
  }
  return window;
}

ipcMain.handle('preview:image', (event, input: ImagePreviewRequest & { inline?: boolean }) => {
  previewHost(event.sender);
  const { workspace, target } = boundPreviewImage(mcpStore.workspace(), input);
  if (!existsSync(target)) throw new Error(`${input?.path} is not there any more.`);

  const image = capture.loadImage(target, workspace);
  const drawn = capture.fit(image, input?.inline ? capture.INLINE_LONG_EDGE : capture.LOOK_LONG_EDGE);
  return {
    dataUrl: capture.dataUrl(drawn.bytes, drawn.mediaType),
    width: image.width,
    height: image.height,
    bytes: image.bytes.length,
  };
});

/**
 * The live page in the Preview pane.
 *
 * The renderer drives this rather than the tool, because the page has to be laid over whatever
 * area the pane ended up occupying and only the renderer knows where that is. `preview_url` just
 * files a preview; opening it is the window's job, on the frame the pane is actually on screen.
 */
pane.onChange((state) => send('preview:page', state));

ipcMain.handle('preview:page:open', (event, url: string) => {
  const window = previewHost(event.sender);
  pane.open(window, previewableUrl(String(url ?? '')));
});

ipcMain.on('preview:page:bounds', (event, bounds: { x: number; y: number; width: number; height: number } | null) => {
  try {
    previewHost(event.sender);
  } catch {
    return;
  }
  pane.setBounds(bounds);
});
ipcMain.handle('preview:page:back', (event) => {
  previewHost(event.sender);
  pane.goBack();
});
ipcMain.handle('preview:page:forward', (event) => {
  previewHost(event.sender);
  pane.goForward();
});
ipcMain.handle('preview:page:reload', (event) => {
  previewHost(event.sender);
  pane.reload();
});
ipcMain.handle('preview:page:close', (event) => {
  previewHost(event.sender);
  pane.close();
});

ipcMain.handle('agents:session', (_event, taskId: string) => {
  const task = taskQueue.find(taskId);
  if (!task?.carbonId) return null;
  const path = carbon.pathFor(task.carbonId);
  return { task, path, markdown: carbon.contents(task.carbonId) ?? (path ? carbon.read(path) : null) };
});

/**
 * The coding environment: a file tree, an editor, a run console and a debugger.
 *
 * Opening a directory here is a person choosing a working directory, so it is treated as one —
 * the tool servers are pointed at it and it counts as confirmed. That is what makes the floating
 * assistant useful: it is reading and writing the same tree you have open, not a different one.
 */
envExec.connect({
  onData: (_id, data) => send('env:output', { data, source: 'run' }),
  onExit: (_id, exit) => send('env:exit', { ...exit, source: 'run' }),
});

envDebug.connect({
  onState: (state) => send('env:debug-state', state),
  onData: (data) => send('env:output', { data, source: 'debug' }),
  onExit: (exit) => send('env:exit', { ...exit, source: 'debug' }),
});

async function openEnvironment(directory: string | null): Promise<{ root: string; entries: envFiles.Entry[] }> {
  const target = directory || mcpStore.workspace();
  const root = envFiles.useRoot(target);

  // Choosing a directory to work in is exactly the nomination the write guard waits for.
  if (mcpStore.workspace() !== root || !mcpStore.workspaceConfirmed()) {
    await withMcpControl(async () => {
      mcpStore.setWorkspace(root, true);
      await mcp.shutdown();
      await mcp.connectEnabled();
    });
    send('mcp:workspace-changed', { workspace: root, confirmed: true });
  }

  return { root, entries: envFiles.list('') };
}

ipcMain.handle('env:open', (_event, directory: string | null) => openEnvironment(directory));
ipcMain.handle('env:list', (_event, directory: string) => envFiles.list(directory));
ipcMain.handle('env:read', (_event, path: string) => envFiles.read(path));
ipcMain.handle('env:write', (_event, path: string, text: string) => envFiles.write(path, text));
ipcMain.handle('env:create', (_event, path: string, kind: 'file' | 'directory') => envFiles.create(path, kind));
ipcMain.handle('env:rename', (_event, from: string, to: string) => envFiles.rename(from, to));
ipcMain.handle('env:delete', (_event, path: string) => envFiles.remove(path));
ipcMain.handle('env:unchanged', (_event, path: string, modified: number) => envFiles.unchangedSince(path, modified));

ipcMain.handle('env:suggestCommand', (_event, path: string) => envExec.suggestCommand(path, envFiles.location()));

ipcMain.handle('env:run', async (_event, commandLine: string, label: string) => {
  assertNotCommittingAutomaticRestart();
  const { command, args } = envExec.splitCommand(commandLine);
  if (!command) throw new Error('There is no command to run.');
  return envExec.start({ command, args, cwd: envFiles.location(), label });
});
ipcMain.handle('env:runState', () => envExec.current());
ipcMain.handle('env:input', (_event, data: string) => envExec.write(data));
ipcMain.handle('env:resize', (_event, cols: number, rows: number) => envExec.resize(cols, rows));
ipcMain.handle('env:stop', () => envExec.stop());

ipcMain.handle('env:debuggable', (_event, path: string) => envDebug.debuggable(path));
ipcMain.handle('env:debugStart', (_event, path: string, breakpoints: envDebug.Breakpoint[]) => {
  assertNotCommittingAutomaticRestart();
  return envDebug.start({ file: envFiles.within(path), root: envFiles.location(), breakpoints });
});
ipcMain.handle('env:debugState', () => envDebug.state());
ipcMain.handle('env:debugBreakpoints', (_event, breakpoints: envDebug.Breakpoint[]) =>
  envDebug.applyBreakpoints(breakpoints)
);
ipcMain.handle('env:debugResume', () => envDebug.resume());
ipcMain.handle('env:debugStepOver', () => envDebug.stepOver());
ipcMain.handle('env:debugStepInto', () => envDebug.stepInto());
ipcMain.handle('env:debugStepOut', () => envDebug.stepOut());
ipcMain.handle('env:debugEval', (_event, expression: string, frameId?: string) =>
  envDebug.evaluate(expression, frameId)
);
ipcMain.handle('env:debugStop', () => envDebug.stop());

// Conversations: the threads themselves, what is selected, what is pinned, and anything typed
// but not sent. Saved here rather than in the renderer's storage so a conversation survives a
// reload, a restart, and a look at the file.
ipcMain.handle('conversations:load', () => conversations.load());
ipcMain.handle('conversations:removeTranscript', (_event, threadId: string) => {
  if (activeThreads.runFor(threadId)) {
    throw new Error('Stop the active turn before deleting this conversation.');
  }
  transcriptCache.remove(threadId);
});
ipcMain.handle('conversations:save', (_event, next: Parameters<typeof conversations.save>[0]) => {
  const before = new Set(conversations.load().threads.map((thread) => thread.id));
  const saved = conversations.save(next);
  const live = new Set(saved.threads.map((thread) => thread.id));
  for (const id of before) {
    if (!live.has(id) && !activeThreads.runFor(id)) transcriptCache.remove(id);
  }
  return saved;
});
ipcMain.handle('conversations:info', () => conversations.info());

// Snitch IPC handlers. Every mutating call answers with the whole project, because these are
// small files and a partial update that disagrees with disk is worse than a slightly larger reply.
ipcMain.handle('snitch:config', () => snitch.config());
ipcMain.handle('snitch:setRoot', (_event, root: string | null) => snitch.setRoot(root));
ipcMain.handle('snitch:projects', () => snitch.listProjects());
ipcMain.handle('snitch:project', (_event, name: string) => snitch.loadProject(name));
ipcMain.handle('snitch:createProject', (_event, name: string, repo?: string | null) =>
  snitch.createProject(name, repo ?? null)
);
ipcMain.handle('snitch:deleteProject', (_event, name: string) => {
  const project = snitch.loadProject(name);
  const liveWorker = orchestrator.snapshot().running.some((entry) => ownsSnitchTarget(entry.issueId, name));
  if (liveWorker || project.items.some((item) => isActiveStage(item.pipeline.stage))) {
    throw new Error('Cancel active fix and QA runs and wait for them to stop before deleting this project.');
  }
  snitch.deleteProject(name);
  for (const item of project.items) transcriptCache.remove(item.id);
  transcriptCache.removePrefix(`snitch:${name}/`);
  return snitch.listProjects();
});
ipcMain.handle('snitch:updateProject', (_event, name: string, patch: snitch.ProjectPatch) =>
  snitch.updateProject(name, patch)
);

ipcMain.handle('snitch:addItem', (_event, name: string, kind: ItemKind, draft: ItemDraft) =>
  snitch.addItem(name, kind, draft)
);
ipcMain.handle('snitch:updateItem', (_event, name: string, item: SnitchItem) => snitch.updateItem(name, item));
ipcMain.handle('snitch:deleteItems', (_event, name: string, itemIds: string[]) => {
  const wanted = new Set(itemIds);
  const doomed = snitch.loadProject(name).items.filter((item) => wanted.has(item.id));
  const liveWorker = orchestrator.snapshot().running.some((entry) => ownsSnitchTarget(entry.issueId, name, wanted));
  if (liveWorker || doomed.some((item) => isActiveStage(item.pipeline.stage))) {
    throw new Error('Cancel the active fix or QA run and wait for it to stop before deleting its item.');
  }
  const saved = snitch.deleteItems(name, itemIds);
  for (const item of doomed) {
    transcriptCache.remove(item.id);
    transcriptCache.removePrefix(`snitch:${name}/${item.id}#`);
  }
  return saved;
});
ipcMain.handle('snitch:setStatus', (_event, name: string, itemIds: string[], status: ItemStatus) =>
  snitch.setStatus(name, itemIds, status)
);
ipcMain.handle('snitch:setRelease', (_event, name: string, itemIds: string[], releaseId: string | null) =>
  snitch.setRelease(name, itemIds, releaseId)
);

ipcMain.handle('snitch:addRelease', (_event, name: string, releaseName: string) =>
  snitch.addRelease(name, releaseName)
);
ipcMain.handle('snitch:updateRelease', (_event, name: string, release: SnitchRelease) =>
  snitch.updateRelease(name, release)
);
ipcMain.handle('snitch:deleteRelease', (_event, name: string, releaseId: string) =>
  snitch.deleteRelease(name, releaseId)
);

// One click: queue the item and wake the orchestrator, which does the rest unattended.
ipcMain.handle('snitch:fix', (_event, name: string, itemId: string) => {
  assertNotCommittingAutomaticRestart();
  return pipeline.dispatch(name, itemId);
});
ipcMain.handle('snitch:cancel', (_event, name: string, itemId: string) => pipeline.cancel(name, itemId));
ipcMain.handle('snitch:acknowledge', (_event, name: string, itemId: string) => pipeline.acknowledge(name, itemId));
ipcMain.handle('snitch:pipeline', () => pipeline.snapshot());

// Carbons — the on-disk record of what each turn actually sent and did.
ipcMain.handle('carbon:list', (_event, limit?: number) => carbon.list(limit ?? 50));
ipcMain.handle('carbon:read', (_event, path: string) => carbon.read(path));
ipcMain.handle('carbon:location', () => carbon.location());
ipcMain.handle('carbon:forThread', (_event, threadId: string) => ({
  id: threadId,
  path: carbon.pathFor(threadId),
}));

/** Writes the whole conversation — every message and every tool call — wherever you choose. */
ipcMain.handle('carbon:export', async (_event, threadId: string, suggestedName: string) => {
  const text = carbon.contents(threadId);
  if (!text) return { saved: false, reason: 'This conversation has no carbon yet — send a message first.' };

  const options = {
    title: 'Export conversation',
    defaultPath: join(app.getPath('downloads'), suggestedName || `${threadId.slice(0, 8)}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  };
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return { saved: false };

  writeFileSync(result.filePath, text);
  return { saved: true, path: result.filePath };
});

// MCP IPC handlers
ipcMain.handle('mcp:list', () => mcp.statuses());
ipcMain.handle('mcp:connect', (_event, id: string) => withMcpControl(() => mcp.connect(id)));
ipcMain.handle('mcp:disconnect', (_event, id: string) => withMcpControl(() => mcp.disconnect(id)));
ipcMain.handle('mcp:connectEnabled', () => withMcpControl(() => mcp.connectEnabled()));
ipcMain.handle('mcp:refresh', (_event, id: string) => withMcpControl(() => mcp.refresh(id)));

ipcMain.handle('mcp:setEnabled', async (_event, id: string, enabled: boolean) => {
  return withMcpControl(async () => {
    mcpStore.update(id, { enabled });
    return enabled ? mcp.connect(id) : mcp.disconnect(id);
  });
});

ipcMain.handle('mcp:setToolEnabled', (_event, id: string, toolName: string, enabled: boolean) => {
  const server = mcpStore.list().find((entry) => entry.id === id);
  if (!server) return null;
  const disabled = new Set(server.disabledTools ?? []);
  enabled ? disabled.delete(toolName) : disabled.add(toolName);
  mcpStore.update(id, { disabledTools: [...disabled] });
  return mcp.statuses().find((status) => status.id === id) ?? null;
});

ipcMain.handle('mcp:call', (_event, id: string, toolName: string, args: Record<string, unknown>) => {
  assertNotCommittingAutomaticRestart();
  return withMcpWorkspace(mcpStore.workspace(), () => mcp.callTool(id, toolName, args ?? {}));
});

ipcMain.handle('mcp:workspace', () => mcpStore.workspace());
ipcMain.handle('mcp:workspaceState', () => ({
  path: mcpStore.workspace(),
  confirmed: mcpStore.workspaceConfirmed(),
}));
/** Accepts the inherited directory as the one to work in, without moving it. */
ipcMain.handle('mcp:confirmWorkspace', () => {
  mcpStore.confirmWorkspace();
  return { path: mcpStore.workspace(), confirmed: true };
});

// Servers read the workspace path when they spawn, so reconnect them to pick up a new one.
ipcMain.handle('mcp:setWorkspace', async (_event, directory: string | null, confirmed = true) => {
  return withMcpControl(async () => {
    // Choosing a directory in the UI is itself the confirmation.
    const applied = mcpStore.setWorkspace(directory, confirmed);
    await mcp.shutdown();
    await mcp.connectEnabled();
    return applied;
  });
});

ipcMain.handle('mcp:storeInfo', () => ({ path: mcpStore.storeLocation() }));

// Recovery shell IPC. State also arrives on 'recovery:state' whenever it changes, so a page that
// loaded late is corrected by the next change; these are the actions from the recovery page.
ipcMain.handle('recovery:state', () => recoveryShell.state());
ipcMain.handle('recovery:send', (_event, line: string) => {
  assertNotCommittingAutomaticRestart();
  return recoveryShell.sendLine(String(line ?? ''));
});
ipcMain.handle('recovery:approve', (_event, approvalId: string, allowed: boolean) =>
  recoveryShell.approve(String(approvalId ?? ''), !!allowed)
);
ipcMain.handle('recovery:cancel', () => recoveryShell.cancel());

/**
 * About window IPC handlers. The about window shows copyright, build number, tech stack, and
 * open source licenses. It is opened by clicking the Antimatter logo in the sidebar.
 */
ipcMain.handle('about:open', () => {
  console.log('[about] open request received');
  try {
    if (!mainWindow || mainWindow.isDestroyed()) {
      console.log('[about] main window not available');
      return false;
    }
    
    // Check if about window already exists
    if (aboutWindow && !aboutWindow.isDestroyed()) {
      console.log('[about] window already exists, focusing');
      aboutWindow.focus();
      return true;
    }
    
    // Create about window
    console.log('[about] creating new window');
    createAboutWindow();
    return true;
  } catch (error) {
    console.error('[about] error opening window:', error);
    return false;
  }
});

ipcMain.handle('about:close', () => {
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.close();
    aboutWindow = null;
  }
  return true;
});

/**
 * System vitals, for the monitor tool window.
 *
 * The renderer polls rather than subscribing: a panel that is closed stops asking, which leaves
 * nothing to leak and nobody to unregister. Electron's own process metrics ride along, because
 * "is the machine busy" and "is Antimatter the reason" are the same question.
 */
const sampler = new Sampler(() =>
  app.getAppMetrics().map((metric) => ({
    pid: metric.pid,
    type: metric.serviceName ?? metric.type,
    cpu: (metric.cpu?.percentCPUUsage ?? 0) / 100,
    // Electron reports the working set in kilobytes.
    memory: (metric.memory?.workingSetSize ?? 0) * 1024,
  }))
);

ipcMain.handle('vitals:sample', () => sampler.sample());

// Model Hub IPC handlers. Every queue mutation answers with the whole list; progress also arrives on
// hub:downloads, so a page that missed an event is corrected by the next one.
ipcMain.handle('hub:state', () => hub.state());
ipcMain.handle('hub:search', (_event, query: HubSearchQuery) => hub.search(query));
ipcMain.handle('hub:model', (_event, repoId: string) => hub.model(repoId));
ipcMain.handle('hub:downloads', () => hub.downloads.list());
ipcMain.handle('hub:download', (_event, input: { repoId: string; revision: string; variantKey: string }) =>
  hub.download(input)
);
ipcMain.handle('hub:pause', (_event, id: string) => {
  hub.downloads.pause(id);
  return hub.downloads.list();
});
ipcMain.handle('hub:resume', (_event, id: string) => {
  hub.downloads.resume(id);
  return hub.downloads.list();
});
ipcMain.handle('hub:cancel', (_event, id: string) => {
  hub.downloads.cancel(id);
  return hub.downloads.list();
});
ipcMain.handle('hub:remove', (_event, id: string, deleteFiles: boolean) => {
  hub.downloads.remove(id, !!deleteFiles);
  return hub.downloads.list();
});
ipcMain.handle('hub:reregister', (_event, id: string) => hub.reregister(id));
ipcMain.handle('hub:setToken', (_event, token: string | null) => hub.settings.setToken(token));
ipcMain.handle('hub:importToken', () => ({ imported: hub.settings.importToken(), token: hub.settings.tokenState() }));
ipcMain.handle('hub:whoami', () => hub.whoami());
ipcMain.handle('hub:setRoot', (_event, path: string | null) => hub.settings.setRoot(path));

// Update IPC handlers. State also arrives on updates:state whenever it changes.
ipcMain.handle('updates:state', () => updates.state());
ipcMain.handle('updates:check', () => updates.check());
ipcMain.handle('updates:apply', () => updates.apply());
ipcMain.handle('updates:setAutomatic', (_event, automatic: boolean) => {
  const state = updates.setAutomatic(!!automatic);
  if (!state.automatic) {
    automaticRestartCoordinator?.cancel();
    cancelPendingRendererPreparation('Automatic updates were turned off.');
  }
  return state;
});
ipcMain.handle('updates:setFeed', (_event, path: string | null) => updates.setFeed(path || null));
ipcMain.handle('updates:restartPrepared', (event, requestId: string, reported: unknown) => {
  const pending = pendingRestartPreparation;
  if (!pending || event.sender !== pending.sender || requestId !== pending.requestId) return false;
  const blockers = Array.isArray(reported)
    ? reported
        .filter((entry): entry is string => typeof entry === 'string')
        .slice(0, 32)
        .map((entry) => entry.slice(0, 500))
    : ['The main window returned an invalid restart response.'];
  pending.finish(blockers);
  return true;
});
/** Relaunches through the installer's launcher (or the AppImage), so the new `current` release opens. */
ipcMain.handle('updates:restart', async () => {
  const target = updates.restartTarget(process.argv.slice(1));
  if (!target) return false;
  await relaunchAfterExit(target, process.env);
  quitApplication();
  return true;
});

// Local beholdd server IPC handlers
ipcMain.handle('beholdd:info', () => beholdd.info());
ipcMain.handle('beholdd:status', () => beholdd.inspectStatus());
ipcMain.handle('beholdd:start', (_event, options: { configPath?: string; host?: string; port?: number }) =>
  beholdd.start(options ?? {})
);
ipcMain.handle('beholdd:restart', (_event, options: { configPath?: string; host?: string; port?: number }) =>
  beholdd.restart(options ?? {})
);
ipcMain.handle('beholdd:stop', () => beholdd.stop());

// Terminal IPC handlers. Sessions live in the main process and outlive the panel, so hiding the
// tool window detaches from a running shell rather than killing it.
terminal.connect({
  onData: (id, data) => send('terminal:data', { id, data }),
  onExit: (id, exit) => send('terminal:exit', { id, ...exit }),
});

ipcMain.handle('terminal:create', (_event, options: { cwd?: string | null; cols?: number; rows?: number }) => {
  assertNotCommittingAutomaticRestart();
  return terminal.create(options ?? {});
});
ipcMain.handle('terminal:list', () => terminal.list());
ipcMain.handle('terminal:history', (_event, id: string) => terminal.history(id));
ipcMain.handle('terminal:write', (_event, id: string, data: string) => terminal.write(id, data));
ipcMain.handle('terminal:resize', (_event, id: string, cols: number, rows: number) =>
  terminal.resize(id, cols, rows)
);
ipcMain.handle('terminal:kill', (_event, id: string) => terminal.kill(id));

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

/**
 * Adds models a source has gained since it was configured.
 *
 * Deliberately additive. `sources.json` is the user's list: they may have pruned it, and a probe
 * that replaced it would undo that every launch, while a probe against a server still starting
 * would blank the picker entirely. Adding what is genuinely new has neither failure mode, and it
 * is the half that cannot be done by hand. Models that should leave the list are removed where
 * they actually became untrue — the hub marking a vanished download not-ready.
 */
async function adoptNewModels(sources: InferenceSource[]): Promise<void> {
  for (const source of sources) {
    if ((source.kind ?? 'beholdd') !== 'beholdd') continue;
    let discovered;
    try {
      discovered = await probeSource(source.baseUrl, source.apiKey || undefined, source.protocol);
    } catch {
      continue;
    }
    if (!discovered.ok || discovered.models.length === 0) continue;

    const models = mergeProbedModels(source.models, discovered.models);
    if (models === source.models) continue;

    const known = new Set(source.models.map((model) => model.id));
    const added = models.filter((model) => !known.has(model.id));
    const saved = sourceStore.save({ ...source, models });
    providerManager.addConfig(saved);
    console.log(
      added.length
        ? `[sources] ${source.name}: adopted ${added.map((model) => model.id).join(', ')} and refreshed model metadata`
        : `[sources] ${source.name}: refreshed model metadata`
    );
  }
}

if (primaryInstance) {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(async () => {
    let compatibility: InferenceSource | null = null;
    try {
      compatibility = llamaVulkan.sourceConfig();
    } catch (error) {
      console.error('[llama-vulkan] compatibility source was not seeded:', error);
    }

    let configuredSources = sourceStore.list();
    const removedStaleCompatibility =
      compatibility === null && configuredSources.some((source) => source.id === llamaVulkan.SOURCE_ID);
    if (removedStaleCompatibility) {
      // This id is reserved for Antimatter's managed bridge. A --skip-model install (or a removed
      // checkpoint) must not leave yesterday's unusable source in the picker or provider registry.
      sourceStore.remove(llamaVulkan.SOURCE_ID);
      configuredSources = configuredSources.filter((source) => source.id !== llamaVulkan.SOURCE_ID);
    }
    configuredSources.forEach((source) => providerManager.addConfig(source));
    // The bundled server is Antimatter's zero-configuration inference source. Bring its HTTP
    // listener up before exposing the composer, so the first message cannot beat server startup.
    const localStatus = await beholdd.start({}).catch((error) => {
      console.error('[beholdd] automatic startup failed:', error);
      return null;
    });

    // A model added to a server after its source was configured was invisible until someone
    // remembered to press Refresh models, because nothing else ever asks the server again. Probe
    // only after the bundled listener has had its startup attempt: otherwise an ordinary relaunch
    // races its own stopped server and never imports new capability metadata. Adoption stays
    // additive, so a curated list remains curated and a source that is down cannot empty it.
    void adoptNewModels(configuredSources);

    // A new profile should be able to send its first message without visiting Settings. Never
    // rewrite an existing source list, and describe a listener we adopted rather than spawned as
    // external so neither the UI nor the user mistakes it for an app-owned process.
    if (configuredSources.length === 0 && localStatus?.ready) {
      const baseUrl = `http://${beholdd.DEFAULT_HOST}:${beholdd.DEFAULT_PORT}/v1`;
      const discovered = await probeSource(baseUrl);
      if (discovered.ok && discovered.models.length > 0) {
        const owned = localStatus.ownership === 'app';
        const seeded = sourceStore.save({
          id: owned ? 'bundled-beholdd' : 'local-beholdd-external',
          name: owned ? 'beholdd (bundled CPU)' : 'beholdd (external local server)',
          kind: 'beholdd',
          protocol: 'openai-chat',
          apiKey: '',
          baseUrl,
          models: discovered.models.map((model) => persistedModel(model)),
          supportsStreaming: true,
          createdAt: Date.now(),
        });
        providerManager.addConfig(seeded);
      } else {
        console.error(
          '[beholdd] bundled endpoint could not be seeded:',
          discovered.error ?? 'the configured server exposes no models'
        );
      }
    }
    // The bridge is advertised from its pinned local model identity, so it can be selected while
    // its authenticated router is still stopped. Starting Antimatter never allocates GPU/model
    // memory; the model selection preflight above starts the router, and its first request loads.
    if (compatibility) {
      const existing = configuredSources.find((source) => source.id === compatibility.id);
      const saved = sourceStore.save({
        ...compatibility,
        createdAt: existing?.createdAt ?? compatibility.createdAt,
      });
      providerManager.addConfig(saved);
    } else if (removedStaleCompatibility && modelChoice.read()?.providerId === llamaVulkan.SOURCE_ID) {
      const fallback = providerManager.listProviders().find((source) => source.models[0]);
      if (fallback) {
        const next = modelChoice.save({ providerId: fallback.id, modelId: fallback.models[0].id });
        lastUsed.select(next.providerId, next.modelId);
      } else {
        modelChoice.clear();
        lastUsed.clear();
      }
    }
    // After the bundled server is up, so re-registering finished downloads reads what it now serves.
    hub.start();
    desktopReady = true;
    createTray();
    await createWindow();
    // Adopt whatever MCP servers are installed on first run, then bring the enabled ones up.
    mcpStore.ensureSeeded();
    watchWorkflow();
    await withMcpControl(() => mcp.connectEnabled()).catch((error) =>
      console.error('[mcp] initial connect failed:', error)
    );
    taskQueue.requeueRunning();
    agentRunner.tick();
    updates.start();
  });
}

app.on('before-quit', () => {
  quitting = true;
});

// If a renderer is destroyed unexpectedly, the tray still owns the desktop application and can
// create a replacement window. Ordinary window closes are intercepted above and never reach here.
app.on('window-all-closed', () => {});

/**
 * A dev reload lands while the coding agent is mid-edit: changing the app's own source (say
 * `src/main/index.ts`) rebuilds and restarts the main process — and that process is the one
 * delivering the result of the very write that triggered it. Without a hold, the kill arrives
 * after the bytes are on disk but before the tool answer crosses the MCP transport, so the
 * model hears "failed", retries into the same restart, and the edit that did land is lost.
 *
 * `will-quit` therefore waits for any in-flight edit (bounded, so a quit can never hang) while
 * the MCP server holds its own exit long enough to answer (see mcp/server.ts). The write is
 * durable and atomic underneath, so even a kill that still lands mid-write leaves the file
 * whole or untouched rather than half-written.
 */
const RELOAD_WRITE_HOLD_MS = 2_000;
let waitForWritesHeld = false;
let waitForLlamaVulkanHeld = false;

app.on('will-quit', (event) => {
  // One wait per quit: a second will-quit (app.quit() after the wait) proceeds straight through.
  if (editLock.busy() && !waitForWritesHeld) {
    event.preventDefault();
    waitForWritesHeld = true;
    void editLock.waitIdle(RELOAD_WRITE_HOLD_MS).finally(() => app.quit());
    return;
  }
  // A detached router owns a process group containing any model worker it launched. Hold this one
  // quit cycle for graceful group shutdown and the bounded SIGKILL fallback; hiding to the tray
  // never reaches will-quit and deliberately leaves inference running.
  if (llamaVulkan.status().ownership === 'app' && !waitForLlamaVulkanHeld) {
    event.preventDefault();
    waitForLlamaVulkanHeld = true;
    void llamaVulkan.stopOnQuit().finally(() => app.quit());
    return;
  }
  for (const [runId, { carbonKey, model, partial, flushedContentLength }] of runningTurnCarbons) {
    const unflushed = partial.slice(flushedContentLength);
    if (unflushed.trim()) {
      carbon.add(carbonKey, { kind: 'assistant', label: 'assistant — partial', body: unflushed, runId, model });
    }
    carbon.add(carbonKey, {
      kind: 'note',
      label: 'note',
      body: 'Antimatter exited while this turn was still running; the inference result is incomplete.',
      runId,
      model,
    });
  }
  runningTurnCarbons.clear();
  for (const [runId, state] of orchestratorCarbonRuns) {
    flushOrchestratorContent(runId, 'assistant — partial');
    carbon.add(state.carbonKey, {
      kind: 'note',
      label: 'orchestrator interrupted',
      body: 'Antimatter exited while this orchestrator turn was still running; the result is incomplete.',
      runId,
      model: state.model,
    });
  }
  orchestratorCarbonRuns.clear();
  tray?.destroy();
  tray = null;
  recoveryShell.shutdown();
  if (watchedWorkflow) unwatchFile(watchedWorkflow);
  agentRunner.shutdown();
  hub.shutdown();
  automaticRestartCoordinator?.stop();
  updates.stop();
  void orchestrator.stop();
  beholdd.stopOnQuit();
  terminal.shutdown();
  envExec.shutdown();
  void envDebug.stop();
  void mcp.shutdown();
});

app.on('activate', () => {
  showMainWindow();
});

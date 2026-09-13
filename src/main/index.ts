import { app, BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'path';
import { ProviderManager } from '../api/providers';
import type { AccessMode, ChatRequest, Message } from '../api/types';
import * as agentRunner from './agents/runner';
import * as agents from './agents/registry';
import * as router from './agents/router';
import * as taskQueue from './agents/tasks';
import type { NewTask } from './agents/tasks';
import * as beholdd from './beholdd';
import * as envDebug from './environment/debug';
import * as envExec from './environment/exec';
import * as envFiles from './environment/files';
import * as carbon from './carbon';
import * as conversations from './conversations';
import * as mcp from './mcp';
import * as mcpStore from './mcpStore';
import { compactionNotice, fitToBudget, promptBudget } from './context';
import { withSituation, type Situation } from './prompt';
import * as modelProfiles from './modelProfiles';
import { runToolLoop, type ToolActivity } from './toolLoop';
import { readConfig, validateForDispatch } from './orchestrator/config';
import { Orchestrator, type WorkflowSnapshot } from './orchestrator/orchestrator';
import { createRunner } from './orchestrator/runner';
import { createTracker, registerTracker } from './orchestrator/tracker';
import { loadWorkflow } from './orchestrator/workflow';
import { ensureWorkspace, workspaceKey } from './orchestrator/workspace';
import { probeSource } from './probe';
import type { ItemDraft, ItemKind, ItemStatus, SnitchItem, SnitchRelease } from './snitch/model';
import { decodeIssueId, Pipeline } from './snitch/pipeline';
import * as snitch from './snitch/store';
import * as sourceStore from './sourceStore';
import * as terminal from './terminal';
import type { InferenceSource } from './sourceStore';
import { Sampler } from './vitals/sampler';

// Disable GPU acceleration for performance
app.disableHardwareAcceleration();

let mainWindow: BrowserWindow | null = null;
const providerManager = ProviderManager.fromConfigs(sourceStore.list());

// Where the projects root is remembered. The projects themselves live wherever it points,
// which is usually ~/.antimatter/snitch but is just as happily an existing Snitch checkout.
snitch.useConfigPath(join(app.getPath('userData'), 'snitch.json'));
modelProfiles.useConfigPath(join(app.getPath('userData'), 'model-profiles.json'));
carbon.useRoot(join(homedir(), '.antimatter', 'carbons'));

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
  provider: { chat(request: ChatRequest): Promise<string> },
  profile: ReturnType<typeof profileFor>,
  dropped: ChatRequest['messages']
): Promise<string | undefined> {
  const transcript = dropped
    .map((message) => `${message.role}: ${message.content}`)
    .join('\n\n')
    .slice(0, 24_000);
  if (!transcript.trim()) return undefined;

  try {
    const summary = await provider.chat({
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
    });
    return summary.trim() || undefined;
  } catch (error) {
    console.error('[context] could not summarize the dropped messages:', error);
    return undefined;
  }
}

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
 * Turns in flight, so one can be stopped.
 *
 * A local model can spend a long time on a turn you have already changed your mind about, and
 * until now the only way out was reloading the window. Aborting is carried all the way into the
 * fetch, so stopping also closes the connection rather than leaving the server generating tokens
 * nobody will read.
 */
const runningTurns = new Map<string, AbortController>();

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

/**
 * The source and model the chat window last actually used.
 *
 * An agent with no pinned model should answer on whatever the person is talking to, not on
 * whichever source happens to be first in the list — the first one is frequently a configured
 * server that is not running, and a task that fails with ECONNREFUSED is indistinguishable from
 * a broken feature.
 */
let lastUsed: { providerId: string; model: string } | null = null;

/**
 * The last turn's full transcript, per conversation.
 *
 * A thread in the renderer holds prose: what was asked and what was answered. It does not hold
 * the tool calls or their results, because those are shown as activity rather than stored as
 * messages. So a turn that continues an earlier one would see the model's account of what it
 * did and none of what it actually did — which, after a turn that ran out of rounds, is exactly
 * the history it most needs.
 *
 * Keeping the expanded list here is enough: when the next request's visible history is one this
 * transcript already contains, the turn resumes from the real thing instead of the summary of it.
 */
const transcripts = new Map<string, Message[]>();
/** Enough for the conversations anyone has open; the oldest is dropped rather than growing. */
const MAX_TRANSCRIPTS = 8;

function rememberTranscript(threadId: string, messages: Message[]): void {
  transcripts.delete(threadId);
  transcripts.set(threadId, messages);
  while (transcripts.size > MAX_TRANSCRIPTS) {
    const oldest = transcripts.keys().next().value;
    if (oldest === undefined) break;
    transcripts.delete(oldest);
  }
}

/**
 * Whether this request carries on from the transcript we kept, matched by message id: every
 * message the renderer sent but the last must be one the transcript already has. A conversation
 * that was edited, or a different one entirely, will not match and gets the ordinary path.
 */
function resumeFrom(threadId: string | undefined, incoming: Message[]): Message[] | null {
  if (!threadId || incoming.length < 2) return null;
  const kept = transcripts.get(threadId);
  if (!kept?.length) return null;

  const known = new Set(kept.map((message) => message.id));
  const history = incoming.slice(0, -1);
  if (!history.every((message) => known.has(message.id))) return null;

  return [...kept, incoming[incoming.length - 1]];
}

/** The facts a turn needs about its own surroundings, read fresh rather than trusted from the renderer. */
const situation = (mode: AccessMode, useTools: boolean): Situation => ({
  workspace: mcpStore.workspace(),
  workspaceConfirmed: mcpStore.workspaceConfirmed(),
  mode,
  tools: useTools ? mcp.enabledTools().map((entry) => entry.tool.name) : [],
});

ipcMain.handle('chat:stream', async (_event, request: ChatRequest) => {
  const provider = providerManager.getProvider(request.providerId);
  if (!provider) throw new Error(`Provider ${request.providerId} not found`);
  lastUsed = { providerId: request.providerId, model: request.model };

  const runId = request.requestId ?? request.model;
  const mode: AccessMode = request.accessMode ?? 'ask';

  // The window is the model's, not the app's. Fit the conversation to it on every turn, which
  // is what makes it a rolling window rather than a truncation that happened once.
  const profile = profileFor(request.providerId, request.model);
  const useTools = request.useTools !== false;
  const budget = promptBudget(profile, useTools);

  // Pick up where the last turn left off, tool results and all, when this is the same thread
  // carrying on. Otherwise the conversation is what the renderer sent.
  const resumed = resumeFrom(request.threadId, request.messages);
  const conversation = resumed ?? request.messages;

  /**
   * One system message, at the front, saying where the model is and that its tools are real.
   * A caller that brought its own brief — the floating assistant does — keeps it; the two are
   * joined rather than one replacing the other.
   */
  const own = conversation.find((message) => message.role === 'system')?.content ?? null;
  const grounded: Message[] = [
    { id: 'system', role: 'system', content: withSituation(own, situation(mode, useTools)) },
    ...conversation.filter((message) => message.role !== 'system'),
  ];

  const fit = fitToBudget(grounded, budget);

  let messages = fit.messages;
  if (fit.compacted > 0) {
    const summary = profile.compaction === 'summarize' ? await summarizeDropped(provider, profile, fit.dropped) : undefined;
    messages = [
      ...fit.messages.slice(0, fit.headCount),
      compactionNotice(fit.compacted, summary),
      ...fit.messages.slice(fit.headCount),
    ];
  }
  const sourceName = providerManager.listProviders().find((entry) => entry.id === request.providerId)?.name ?? request.providerId;
  const carbonKey = request.threadId ?? runId;
  const record = carbon.ensure({
    threadId: carbonKey,
    model: request.model,
    sourceName,
    // The line that would have answered "it says it wrote files and I cannot find them".
    workspace: mcpStore.workspace(),
    accessMode: mode,
    contextTokens: profile.contextTokens,
    compacted: fit.compacted,
  });
  send('chat:carbon', { threadId: carbonKey, id: record.id, path: record.path });
  // The prompt the model was given, recorded once per conversation: when a turn behaves oddly,
  // what it was told about itself is the first thing worth being able to read.
  if (request.messages.length === 1) {
    carbon.add(carbonKey, { kind: 'system', label: 'system', body: grounded[0].content });
  }

  // Only what this turn adds: earlier turns are already in the file.
  const asked = request.messages[request.messages.length - 1];
  if (asked) carbon.add(carbonKey, { kind: 'user', label: 'user', body: asked.content ?? '' });

  send('chat:context', {
    runId,
    modelId: request.model,
    contextTokens: profile.contextTokens,
    contextSource: profile.contextSource,
    maxOutputTokens: profile.maxOutputTokens,
    budgetTokens: fit.budgetTokens,
    estimatedTokens: fit.estimatedTokens,
    compacted: fit.compacted,
    summarized: fit.compacted > 0 && profile.compaction === 'summarize',
  });

  const controller = new AbortController();
  runningTurns.set(runId, controller);

  const steer: Steer = { queued: null, interrupt: new AbortController(), wantsNow: false };
  steering.set(runId, steer);

  try {
    const result = await runToolLoop({
      provider,
      request: { ...request, messages, maxTokens: profile.maxOutputTokens },
      runId,
      mode,
      signal: controller.signal,
      // Interactive turns only: an unattended run's workspace comes from configuration.
      workspaceConfirmed: mcpStore.workspaceConfirmed(),
      workspace: mcpStore.workspace(),
      // A long turn accumulates its own context; keep it inside the window between rounds.
      fit: (conversation) => fitToBudget(conversation, budget).messages,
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
        carbon.add(carbonKey, { kind: 'note', label: 'steered', body: note });
      },
      onContent: (content) => send('chat:stream-data', { id: runId, content }),
      // Proof of life while nothing is being printed, which is most of a tool call on a slow model.
      onAlive: () => send('chat:alive', { id: runId, at: Date.now() }),
      // The renderer keys activity by the message it belongs to.
      onActivity: (activity: ToolActivity) => {
        send('tools:activity', { ...activity, requestId: activity.runId });
        // Only the settled states: a carbon wants what a tool did, not every transition.
        if (activity.status === 'done' || activity.status === 'failed' || activity.status === 'denied') {
          carbon.add(carbonKey, {
            kind: 'tool',
            label: `${activity.toolName} — ${activity.status}`,
            body: `arguments:\n${activity.args}\n\nresult:\n${activity.result ?? '(nothing)'}`,
          });
        }
      },
      requestApproval: (activity) => askPermission({ ...activity, requestId: activity.runId }),
    });

    carbon.add(carbonKey, { kind: 'assistant', label: 'assistant', body: result.content || '(no text)' });
    carbon.note(
      carbonKey,
      `${result.rounds} round(s), ${result.toolCalls} tool call(s); ended because it ${
        result.reason === 'finished' ? 'finished' : result.reason === 'stalled' ? 'was repeating itself' : 'hit the round ceiling'
      }.`
    );

    // Keep the expanded conversation so "carry on" is a real continuation and not a fresh start
    // working from the model's own account of what it did.
    rememberTranscript(carbonKey, result.transcript);

    // Say which of the three ways it ended, and what to do about it. A turn that was cut off
    // reads exactly like one that gave up unless this is spelled out.
    if (result.reason === 'limit') {
      send('chat:stream-data', {
        id: runId,
        content:
          `\n\n_Paused after ${result.rounds} rounds of tool calls — the ceiling, not the end of the job. ` +
          `Say "continue" and it picks up with every tool result from this turn still in front of it._`,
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
    // A turn the user stopped is not a failure to report as one; whatever it had already
    // written stays on screen, with a line saying why it ends there.
    if (controller.signal.aborted) {
      carbon.note(carbonKey, 'Stopped by the user.');
      send('chat:stream-data', { id: runId, content: '\n\n_Stopped._' });
      return;
    }
    carbon.note(carbonKey, `Failed: ${(error as Error).message}`);
    throw error;
  } finally {
    runningTurns.delete(runId);
    steering.delete(runId);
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

/**
 * Snitch: the issue tracker, and the pipeline that turns one of its bugs into a dispatched run.
 *
 * The pipeline is registered as a tracker kind, which is the whole integration — the scheduler
 * already knows how to claim work, give it a workspace and retry it, so "fix this bug" is not a
 * second execution path, just another source of issues. Set `tracker.kind: snitch` in
 * WORKFLOW.md and the Fix button in the Snitch tool window feeds this loop.
 */
let wakeTimer: ReturnType<typeof setTimeout> | null = null;

/** A dispatch or a stage change means there is new work; poll soon rather than at the cadence. */
const wakeOrchestrator = () => {
  if (wakeTimer) return;
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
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

    return { provider, providerId: chosen.id, model, maxOutputTokens: profileFor(chosen.id, model).maxOutputTokens };
  },
  // Tool servers read their workspace when they spawn, so this reconnects them.
  useWorkspace: async (path) => {
    mcpStore.setWorkspace(path);
    await mcp.shutdown();
    await mcp.connectEnabled();
  },
  onActivity: (activity) => send('orchestrator:activity', activity),
  onContent: (runId, content) => send('orchestrator:content', { runId, content }),
  // Snitch items move through their stages on the back of these; anything else ignores them.
  onTurnStart: (issue) => pipeline.onTurnStart(issue.id),
  onTurnEnd: (issue, result) => pipeline.onTurnEnd(issue.id, result),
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

/**
 * Agents and the task queue.
 *
 * The runner shares the chat window's provider and tool loop; what it does not share is a
 * workspace, so it works one task at a time (see agents/runner.ts). Everything the UI needs to
 * answer "who is busy, and what happened" comes out of the queue and the carbons.
 */
const agentProvider = (providerName: string | null, model: string | null) => {
  const configs = providerManager.listProviders();
  const fallback = configs.find((entry) => entry.id === lastUsed?.providerId) ?? configs[0];
  const chosen = providerName
    ? configs.find((entry) => entry.id === providerName || entry.name === providerName) ?? fallback
    : fallback;
  if (!chosen) return null;

  const provider = providerManager.getProvider(chosen.id);
  // Same reasoning for the model: the one in use beats the first one the source lists.
  const inherited = chosen.id === lastUsed?.providerId ? lastUsed.model : null;
  const chosenModel = model ?? inherited ?? chosen.models[0]?.id;
  if (!provider || !chosenModel) return null;

  const profile = profileFor(chosen.id, chosenModel);
  return {
    provider,
    providerId: chosen.id,
    model: chosenModel,
    sourceName: chosen.name,
    maxOutputTokens: profile.maxOutputTokens,
    budgetTokens: promptBudget(profile, true),
  };
};

agentRunner.configure({
  resolveProvider: agentProvider,
  useWorkspace: async (path) => {
    // An agent's directory comes from its task, not from a person, so it is never confirmed:
    // writes still go through the same guard interactive chat does.
    mcpStore.setWorkspace(path);
    await mcp.shutdown();
    await mcp.connectEnabled();
  },
  defaultWorkspace: () => mcpStore.workspace(),
  defaultWorkspaceConfirmed: () => mcpStore.workspaceConfirmed(),
  onActivity: (activity) => send('agents:activity', activity),
  onContent: (taskId, content) => send('agents:content', { taskId, content }),
  onChange: () => send('agents:changed', { at: Date.now() }),
});

/** Scheduled work needs someone to notice it is due; a minute is fine for a minute-granular spec. */
const DUE_CHECK_MS = 20_000;
setInterval(() => agentRunner.tick(), DUE_CHECK_MS).unref();

/**
 * The renderer says what chat is pointed at as it dispatches. Without this, an agent dispatched
 * before anyone has sent a message falls back to the first configured source, which is often one
 * that is not running.
 */
ipcMain.handle('agents:useSource', (_event, providerId: string, model: string) => {
  if (providerId && model) lastUsed = { providerId, model };
});

ipcMain.handle('agents:list', () => agents.ensureSeeded());
ipcMain.handle('agents:save', (_event, definition: Parameters<typeof agents.save>[0]) => agents.save(definition));
ipcMain.handle('agents:remove', (_event, id: string) => agents.remove(id));
ipcMain.handle('agents:location', () => agents.location());

ipcMain.handle('agents:tasks', () => taskQueue.list());
ipcMain.handle('agents:counts', () => taskQueue.counts());
ipcMain.handle('agents:activity', () => {
  const names = new Map(agents.list().map((agent) => [agent.id, agent.name] as const));
  return { active: taskQueue.activity(names), busy: agentRunner.busy(), counts: taskQueue.counts() };
});

ipcMain.handle('agents:dispatch', (_event, input: NewTask) => {
  const task = taskQueue.add(input);
  agentRunner.tick();
  return task;
});

/** Asks the main model who a request belongs to, then queues it for them. */
ipcMain.handle('agents:route', async (_event, text: string, workspace?: string | null) => {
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
    mcpStore.setWorkspace(root, true);
    await mcp.shutdown();
    await mcp.connectEnabled();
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
  const { command, args } = envExec.splitCommand(commandLine);
  if (!command) throw new Error('There is no command to run.');
  return envExec.start({ command, args, cwd: envFiles.location(), label });
});
ipcMain.handle('env:runState', () => envExec.current());
ipcMain.handle('env:input', (_event, data: string) => envExec.write(data));
ipcMain.handle('env:resize', (_event, cols: number, rows: number) => envExec.resize(cols, rows));
ipcMain.handle('env:stop', () => envExec.stop());

ipcMain.handle('env:debuggable', (_event, path: string) => envDebug.debuggable(path));
ipcMain.handle('env:debugStart', (_event, path: string, breakpoints: envDebug.Breakpoint[]) =>
  envDebug.start({ file: envFiles.within(path), root: envFiles.location(), breakpoints })
);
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
ipcMain.handle('conversations:save', (_event, next: Parameters<typeof conversations.save>[0]) =>
  conversations.save(next)
);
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
  snitch.deleteProject(name);
  return snitch.listProjects();
});
ipcMain.handle('snitch:updateProject', (_event, name: string, patch: snitch.ProjectPatch) =>
  snitch.updateProject(name, patch)
);

ipcMain.handle('snitch:addItem', (_event, name: string, kind: ItemKind, draft: ItemDraft) =>
  snitch.addItem(name, kind, draft)
);
ipcMain.handle('snitch:updateItem', (_event, name: string, item: SnitchItem) => snitch.updateItem(name, item));
ipcMain.handle('snitch:deleteItems', (_event, name: string, itemIds: string[]) => snitch.deleteItems(name, itemIds));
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
ipcMain.handle('snitch:fix', (_event, name: string, itemId: string) => pipeline.dispatch(name, itemId));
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
  // Choosing a directory in the UI is itself the confirmation.
  const applied = mcpStore.setWorkspace(directory, confirmed);
  await mcp.shutdown();
  await mcp.connectEnabled();
  return applied;
});

ipcMain.handle('mcp:storeInfo', () => ({ path: mcpStore.storeLocation() }));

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

// Terminal IPC handlers. Sessions live in the main process and outlive the panel, so hiding the
// tool window detaches from a running shell rather than killing it.
terminal.connect({
  onData: (id, data) => send('terminal:data', { id, data }),
  onExit: (id, exit) => send('terminal:exit', { id, ...exit }),
});

ipcMain.handle('terminal:create', (_event, options: { cwd?: string | null; cols?: number; rows?: number }) =>
  terminal.create(options ?? {})
);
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
  terminal.shutdown();
  envExec.shutdown();
  void envDebug.stop();
  void mcp.shutdown();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

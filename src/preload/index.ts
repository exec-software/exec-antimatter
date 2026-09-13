import { contextBridge, ipcRenderer } from 'electron';
import type { ChatRequest, ProviderConfig } from '../api/types';

/** Subscribes to a main-process channel and hands back an unsubscribe function. */
const subscribe = <T>(channel: string, callback: (payload: T) => void) => {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('electronAPI', {
  // Inference sources
  providers: {
    list: (): Promise<ProviderConfig[]> => ipcRenderer.invoke('providers:list'),
    add: (config: ProviderConfig): Promise<ProviderConfig> => ipcRenderer.invoke('providers:add', config),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke('providers:delete', id),
    probe: (options: { baseUrl: string; apiKey?: string }) => ipcRenderer.invoke('providers:probe', options),
    storeInfo: () => ipcRenderer.invoke('providers:storeInfo'),
  },

  // Chat
  chat: {
    complete: (request: ChatRequest): Promise<string> => ipcRenderer.invoke('chat:complete', request),
    startStream: (request: ChatRequest): Promise<void> => ipcRenderer.invoke('chat:stream', request),
    /** Stops a turn in flight. Returns false when it had already finished. */
    cancel: (runId: string): Promise<boolean> => ipcRenderer.invoke('chat:cancel', runId),
    /** Queues a note for the running turn. `now` cuts the current generation short. */
    steer: (runId: string, text: string, now = false): Promise<boolean> =>
      ipcRenderer.invoke('chat:steer', runId, text, now),
    unsteer: (runId: string): Promise<boolean> => ipcRenderer.invoke('chat:steer-cancel', runId),
  },

  // Tool calls the model makes during a chat
  tools: {
    approve: (callId: string, approved: boolean): Promise<boolean> =>
      ipcRenderer.invoke('tools:approve', callId, approved),
  },

  // MCP tool servers
  mcp: {
    list: () => ipcRenderer.invoke('mcp:list'),
    connect: (id: string) => ipcRenderer.invoke('mcp:connect', id),
    disconnect: (id: string) => ipcRenderer.invoke('mcp:disconnect', id),
    connectEnabled: () => ipcRenderer.invoke('mcp:connectEnabled'),
    refresh: (id: string) => ipcRenderer.invoke('mcp:refresh', id),
    setEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('mcp:setEnabled', id, enabled),
    setToolEnabled: (id: string, toolName: string, enabled: boolean) =>
      ipcRenderer.invoke('mcp:setToolEnabled', id, toolName, enabled),
    call: (id: string, toolName: string, args: Record<string, unknown>) =>
      ipcRenderer.invoke('mcp:call', id, toolName, args),
    workspace: () => ipcRenderer.invoke('mcp:workspace'),
    /** The directory in use, and whether anyone chose it. Writes are refused until they have. */
    workspaceState: () => ipcRenderer.invoke('mcp:workspaceState'),
    confirmWorkspace: () => ipcRenderer.invoke('mcp:confirmWorkspace'),
    setWorkspace: (directory: string | null, confirmed = true) =>
      ipcRenderer.invoke('mcp:setWorkspace', directory, confirmed),
    storeInfo: () => ipcRenderer.invoke('mcp:storeInfo'),
  },

  // Symphony orchestrator
  orchestrator: {
    start: () => ipcRenderer.invoke('orchestrator:start'),
    stop: () => ipcRenderer.invoke('orchestrator:stop'),
    /** Runs one poll tick immediately instead of waiting for the cadence. */
    tick: () => ipcRenderer.invoke('orchestrator:tick'),
    snapshot: () => ipcRenderer.invoke('orchestrator:snapshot'),
    /** Reads WORKFLOW.md and reports why dispatch would be blocked, without starting anything. */
    workflow: () => ipcRenderer.invoke('orchestrator:workflow'),
  },

  // Snitch: projects, issues and requests, plus the one-click fix pipeline
  snitch: {
    config: () => ipcRenderer.invoke('snitch:config'),
    setRoot: (root: string | null) => ipcRenderer.invoke('snitch:setRoot', root),
    projects: () => ipcRenderer.invoke('snitch:projects'),
    project: (name: string) => ipcRenderer.invoke('snitch:project', name),
    createProject: (name: string, repo?: string | null) => ipcRenderer.invoke('snitch:createProject', name, repo),
    deleteProject: (name: string) => ipcRenderer.invoke('snitch:deleteProject', name),
    updateProject: (name: string, patch: unknown) => ipcRenderer.invoke('snitch:updateProject', name, patch),
    addItem: (name: string, kind: string, draft: unknown) => ipcRenderer.invoke('snitch:addItem', name, kind, draft),
    updateItem: (name: string, item: unknown) => ipcRenderer.invoke('snitch:updateItem', name, item),
    deleteItems: (name: string, itemIds: string[]) => ipcRenderer.invoke('snitch:deleteItems', name, itemIds),
    setStatus: (name: string, itemIds: string[], status: string) =>
      ipcRenderer.invoke('snitch:setStatus', name, itemIds, status),
    setRelease: (name: string, itemIds: string[], releaseId: string | null) =>
      ipcRenderer.invoke('snitch:setRelease', name, itemIds, releaseId),
    addRelease: (name: string, releaseName: string) => ipcRenderer.invoke('snitch:addRelease', name, releaseName),
    updateRelease: (name: string, release: unknown) => ipcRenderer.invoke('snitch:updateRelease', name, release),
    deleteRelease: (name: string, releaseId: string) => ipcRenderer.invoke('snitch:deleteRelease', name, releaseId),
    /** Queues the item for an unattended fix, then a QA pass. */
    fix: (name: string, itemId: string) => ipcRenderer.invoke('snitch:fix', name, itemId),
    cancel: (name: string, itemId: string) => ipcRenderer.invoke('snitch:cancel', name, itemId),
    acknowledge: (name: string, itemId: string) => ipcRenderer.invoke('snitch:acknowledge', name, itemId),
    pipeline: () => ipcRenderer.invoke('snitch:pipeline'),
  },

  // Carbons: the on-disk record of what each turn sent and did
  carbon: {
    list: (limit?: number) => ipcRenderer.invoke('carbon:list', limit),
    read: (path: string) => ipcRenderer.invoke('carbon:read', path),
    location: () => ipcRenderer.invoke('carbon:location'),
    forThread: (threadId: string) => ipcRenderer.invoke('carbon:forThread', threadId),
    /** Saves the whole conversation, tool calls included, as Markdown. */
    export: (threadId: string, suggestedName: string) =>
      ipcRenderer.invoke('carbon:export', threadId, suggestedName),
  },

  // Agents, and the queue of work they are given
  agents: {
    list: () => ipcRenderer.invoke('agents:list'),
    /** Tells the runner which source chat is using, for agents that pin none of their own. */
    useSource: (providerId: string, model: string) => ipcRenderer.invoke('agents:useSource', providerId, model),
    save: (definition: unknown) => ipcRenderer.invoke('agents:save', definition),
    remove: (id: string) => ipcRenderer.invoke('agents:remove', id),
    location: () => ipcRenderer.invoke('agents:location'),
    tasks: () => ipcRenderer.invoke('agents:tasks'),
    counts: () => ipcRenderer.invoke('agents:counts'),
    /** Who is working, whether anything is running, and the totals. One call per refresh. */
    activity: () => ipcRenderer.invoke('agents:activity'),
    dispatch: (task: unknown) => ipcRenderer.invoke('agents:dispatch', task),
    /** Lets the main model choose the agent, then queues the work for it. */
    route: (text: string, workspace?: string | null) => ipcRenderer.invoke('agents:route', text, workspace),
    cancelTask: (taskId: string) => ipcRenderer.invoke('agents:cancelTask', taskId),
    removeTask: (taskId: string) => ipcRenderer.invoke('agents:removeTask', taskId),
    /** The carbon behind a run, which is how you open a session after the fact. */
    session: (taskId: string) => ipcRenderer.invoke('agents:session', taskId),
  },

  // Per-model context window and output ceiling
  profiles: {
    get: (providerId: string, modelId: string) => ipcRenderer.invoke('profiles:get', providerId, modelId),
    set: (providerId: string, modelId: string, patch: unknown) =>
      ipcRenderer.invoke('profiles:set', providerId, modelId, patch),
    storeInfo: () => ipcRenderer.invoke('profiles:storeInfo'),
  },

  // Terminal sessions. The pty lives in the main process; this is just the wire to it.
  terminal: {
    create: (options: { cwd?: string | null; cols?: number; rows?: number }) =>
      ipcRenderer.invoke('terminal:create', options),
    list: () => ipcRenderer.invoke('terminal:list'),
    /** Everything the session has printed, for a panel attaching to a shell already running. */
    history: (id: string) => ipcRenderer.invoke('terminal:history', id),
    write: (id: string, data: string) => ipcRenderer.invoke('terminal:write', id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.invoke('terminal:resize', id, cols, rows),
    kill: (id: string) => ipcRenderer.invoke('terminal:kill', id),
  },

  // System vitals for the monitor panel. Polled, so a closed panel costs nothing.
  vitals: {
    sample: () => ipcRenderer.invoke('vitals:sample'),
  },

  // Local beholdd server
  beholdd: {
    info: () => ipcRenderer.invoke('beholdd:info'),
    status: () => ipcRenderer.invoke('beholdd:status'),
    start: (options: { configPath?: string; host?: string; port?: number }) =>
      ipcRenderer.invoke('beholdd:start', options),
    restart: (options: { configPath?: string; host?: string; port?: number }) =>
      ipcRenderer.invoke('beholdd:restart', options),
    stop: () => ipcRenderer.invoke('beholdd:stop'),
  },

  // Workspace
  workspace: {
    chooseDirectory: (): Promise<string | null> => ipcRenderer.invoke('workspace:choose-directory'),
    chooseFile: (options?: { title?: string }): Promise<string | null> =>
      ipcRenderer.invoke('workspace:choose-file', options),
  },

  // Listen for stream data coming from main process
  onStreamData: (callback: (data: { id: string; content: string }) => void) =>
    subscribe('chat:stream-data', callback),

  // Which carbon a conversation is being written to.
  onChatCarbon: (callback: (event: { threadId: string; id: string; path: string }) => void) =>
    subscribe('chat:carbon', callback),

  // A queued steer was taken up by the model.
  onChatSteered: (callback: (event: { id: string; note: string; at: number }) => void) =>
    subscribe('chat:steered', callback),

  // The source is alive but has produced nothing yet — a keepalive, or a frame with no content.
  onChatAlive: (callback: (beat: { id: string; at: number }) => void) => subscribe('chat:alive', callback),

  // Listen for tool activity and permission prompts
  onToolActivity: (callback: (activity: unknown) => void) => subscribe('tools:activity', callback),
  onToolApproval: (callback: (request: unknown) => void) => subscribe('tools:approval-request', callback),

  // Listen for orchestrator progress. Agent runs are unattended, so these are the only
  // window into what a session is doing while it does it.
  onOrchestratorActivity: (callback: (activity: unknown) => void) => subscribe('orchestrator:activity', callback),
  onOrchestratorContent: (callback: (chunk: unknown) => void) => subscribe('orchestrator:content', callback),
  onOrchestratorLog: (callback: (entry: unknown) => void) => subscribe('orchestrator:log', callback),

  // Snitch items are edited by people in the UI and by agents in the workspace, so the panel
  // reloads on this rather than trusting whatever it last rendered.
  onSnitchChanged: (callback: (change: { reason: string; at: number }) => void) =>
    subscribe('snitch:changed', callback),

  // What the window looked like for a turn: how full it was, and what had to be folded away.
  onChatContext: (callback: (report: unknown) => void) => subscribe('chat:context', callback),

  // The queue moved: something was claimed, finished, or fell due.
  onAgentsChanged: (callback: (change: { at: number }) => void) => subscribe('agents:changed', callback),
  onAgentActivity: (callback: (activity: unknown) => void) => subscribe('agents:activity', callback),
  onAgentContent: (callback: (chunk: { taskId: string; content: string }) => void) =>
    subscribe('agents:content', callback),

  // Terminal output, and the shell going away.
  onTerminalData: (callback: (chunk: { id: string; data: string }) => void) => subscribe('terminal:data', callback),
  onTerminalExit: (callback: (exit: { id: string; code: number; signal?: number }) => void) =>
    subscribe('terminal:exit', callback),
});

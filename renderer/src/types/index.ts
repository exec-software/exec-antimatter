export type Role = 'user' | 'assistant' | 'system';

export interface Attachment {
  id: string;
  name: string;
  size: number;
  content: string;
}

/** What a tool is allowed to do, which is what the permission modes gate on. */
export type ToolTier = 'read' | 'write' | 'danger';

export type ToolStatus = 'pending' | 'running' | 'done' | 'failed' | 'denied';

/** One tool call the model made during a turn, as it progresses. */
export interface ToolActivity {
  callId: string;
  /** The assistant message this call belongs to. */
  requestId: string;
  serverId: string;
  serverName: string;
  toolName: string;
  tier: ToolTier;
  args: string;
  status: ToolStatus;
  result?: string;
  awaitingApproval?: boolean;
}

/** Per-turn telemetry, recorded as a message is sent or streamed (read by the Research view). */
export interface MessageMeta {
  createdAt: number;
  modelId?: string;
  sourceName?: string;
  firstTokenAt?: number;
  finishedAt?: number;
  chunks?: number;
  failed?: boolean;
  tools?: ToolActivity[];
}

export interface Message {
  id: string;
  role: Role;
  content: string;
  attachments?: Attachment[];
  meta?: MessageMeta;
}

export type ViewMode = 'transcript' | 'atlas' | 'research' | 'code';

export type AppPage = 'chat' | 'settings' | 'tools' | 'orchestrator';

export interface Model {
  id: string;
  name: string;
  contextWindow?: number;
}

/** How Antimatter reaches a source. Every kind speaks the OpenAI-compatible HTTP API. */
export type SourceKind = 'beholdd' | 'llama-cpp' | 'ollama' | 'openai';

export interface ProviderConfig {
  id: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  models: Model[];
  supportsStreaming: boolean;
  kind?: SourceKind;
  createdAt?: number;
}

export interface ProbedModel extends Model {
  /** beholdd reports whether a model is resident; other servers omit it. */
  loaded?: boolean;
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  models: ProbedModel[];
  error?: string;
}

export interface SourceStoreInfo {
  path: string;
  encrypted: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  enabled: boolean;
}

export interface McpServerStatus {
  id: string;
  name: string;
  enabled: boolean;
  connected: boolean;
  connecting: boolean;
  error: string | null;
  serverInfo: { name?: string; version?: string } | null;
  tools: McpTool[];
}

export interface McpToolCallResult {
  ok: boolean;
  text: string;
}

/** One agent session the orchestrator currently has in flight (spec §13.3). */
export interface OrchestratorRun {
  issueId: string;
  identifier: string;
  title: string;
  state: string;
  phase: string;
  attempt: number | null;
  startedAt: number;
  turnCount: number;
  sessionId: string | null;
}

export interface OrchestratorRetry {
  issueId: string;
  identifier: string;
  attempt: number;
  dueAt: number;
  error: string | null;
}

export interface OrchestratorSnapshot {
  running: OrchestratorRun[];
  retrying: OrchestratorRetry[];
  totals: { inputTokens: number; outputTokens: number; totalTokens: number; secondsRunning: number };
  rateLimits: unknown | null;
  pollIntervalMs: number;
  maxConcurrentAgents: number;
}

/** The subset of the typed workflow config the UI displays. */
export interface WorkflowConfigView {
  tracker: { kind: string | null; endpoint: string; activeStates: string[]; terminalStates: string[] };
  pollIntervalMs: number;
  workspaceRoot: string;
  agent: { maxConcurrentAgents: number; maxTurns: number };
  runner: { approvalPolicy: string | null; providerId: string | null; model: string | null };
}

export interface WorkflowReport {
  path: string;
  ok: boolean;
  /** Why dispatch would be skipped; empty when the workflow is ready. */
  problems: string[];
  config: WorkflowConfigView | null;
  promptChars: number;
}

export interface OrchestratorLog {
  level: 'info' | 'warn' | 'error';
  message: string;
  issueId?: string;
  issueIdentifier?: string;
  sessionId?: string;
  at: number;
}

export interface BeholddManifest {
  name: string;
  description: string | null;
  source: string;
  version: string | null;
  commit: string | null;
  committedAt: string | null;
  dirty: boolean;
  builtAt: string;
  builtBy: string;
  artifacts: { path: string; bytes: number; sha256: string }[];
}

export interface BeholddInfo {
  binaryPath: string;
  installed: boolean;
  manifest: BeholddManifest | null;
  defaultConfigPath: string;
  exampleConfigPath: string;
  defaultHost: string;
  defaultPort: number;
}

export interface BeholddStatus {
  running: boolean;
  pid: number | null;
  startedAt: number | null;
  host: string | null;
  port: number | null;
  configPath: string | null;
  lastExit: { code: number | null; signal: string | null; at: number } | null;
  logs: string[];
}

export interface Thread {
  id: string;
  title: string;
  messages: Message[];
  projectId: string;
  createdAt: number;
  providerId?: string;
  modelId?: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
}

export interface PinnedConversation {
  id: string;
  threadId: string;
  messageId: string;
  snippet: string;
  sourceName: string;
  createdAt: number;
}

export type AccessMode = 'read' | 'ask' | 'full';

export interface AccessSettings {
  directory: string | null;
  mode: AccessMode;
}

export type ActivityPhase = 'idle' | 'thinking' | 'streaming' | 'done' | 'error';

export interface StreamStats {
  phase: ActivityPhase;
  startedAt: number;
  firstTokenAt: number;
  lastTokenAt: number;
  finishedAt: number;
  chunks: number;
  chars: number;
}

export interface StreamData {
  id: string;
  content: string;
}

declare global {
  interface Window {
    electronAPI: {
      providers: {
        list(): Promise<ProviderConfig[]>;
        add(config: ProviderConfig): Promise<ProviderConfig>;
        remove(id: string): Promise<boolean>;
        probe(options: { baseUrl: string; apiKey?: string }): Promise<ProbeResult>;
        storeInfo(): Promise<SourceStoreInfo>;
      };
      chat: {
        complete(request: any): Promise<string>;
        startStream(request: any): Promise<void>;
      };
      tools: {
        approve(callId: string, approved: boolean): Promise<boolean>;
      };
      mcp: {
        list(): Promise<McpServerStatus[]>;
        connect(id: string): Promise<McpServerStatus>;
        disconnect(id: string): Promise<McpServerStatus | null>;
        connectEnabled(): Promise<McpServerStatus[]>;
        refresh(id: string): Promise<McpServerStatus | null>;
        setEnabled(id: string, enabled: boolean): Promise<McpServerStatus | null>;
        setToolEnabled(id: string, toolName: string, enabled: boolean): Promise<McpServerStatus | null>;
        call(id: string, toolName: string, args: Record<string, unknown>): Promise<McpToolCallResult>;
        workspace(): Promise<string>;
        setWorkspace(directory: string | null): Promise<string>;
        storeInfo(): Promise<{ path: string }>;
      };
      orchestrator: {
        start(): Promise<OrchestratorSnapshot>;
        stop(): Promise<OrchestratorSnapshot>;
        tick(): Promise<OrchestratorSnapshot>;
        snapshot(): Promise<OrchestratorSnapshot>;
        workflow(): Promise<WorkflowReport>;
      };
      beholdd: {
        info(): Promise<BeholddInfo>;
        status(): Promise<BeholddStatus>;
        start(options: { configPath?: string; host?: string; port?: number }): Promise<BeholddStatus>;
        restart(options: { configPath?: string; host?: string; port?: number }): Promise<BeholddStatus>;
        stop(): Promise<BeholddStatus>;
      };
      workspace: {
        chooseDirectory(): Promise<string | null>;
        chooseFile(options?: { title?: string }): Promise<string | null>;
      };
      onStreamData(callback: (data: StreamData) => void): () => void;
      onToolActivity(callback: (activity: ToolActivity) => void): () => void;
      onToolApproval(callback: (request: ToolActivity) => void): () => void;
      onOrchestratorActivity(callback: (activity: ToolActivity) => void): () => void;
      onOrchestratorContent(callback: (chunk: { runId: string; content: string }) => void): () => void;
      onOrchestratorLog(callback: (entry: OrchestratorLog) => void): () => void;
    };
  }
}

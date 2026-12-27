export const CHAT_IMPORT_SOURCES = ['claude', 'codex', 'opencode', 'cursor', 'antigravity', 'gemini'] as const;
export type ChatImportSource = typeof CHAT_IMPORT_SOURCES[number];
export type ChatImportFormat = 'claude-export' | 'claude-code' | 'codex-rollout' | 'opencode-export'
  | 'cursor-jsonl' | 'cursor-markdown' | 'antigravity-jsonl' | 'gemini-session';

export const CHAT_IMPORT_LABELS: Record<ChatImportSource, string> = {
  claude: 'Claude',
  codex: 'Codex',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  gemini: 'Gemini CLI',
};

export const CHAT_IMPORT_FORMATS: Record<ChatImportFormat, { source: ChatImportSource; label: string }> = {
  'claude-export': { source: 'claude', label: 'Claude export' },
  'claude-code': { source: 'claude', label: 'Claude Code' },
  'codex-rollout': { source: 'codex', label: 'Codex session' },
  'opencode-export': { source: 'opencode', label: 'OpenCode session' },
  'cursor-jsonl': { source: 'cursor', label: 'Cursor agent transcript' },
  'cursor-markdown': { source: 'cursor', label: 'Cursor export' },
  'antigravity-jsonl': { source: 'antigravity', label: 'Antigravity transcript' },
  'gemini-session': { source: 'gemini', label: 'Gemini CLI session' },
};

export const CHAT_IMPORT_EXTENSIONS: Record<ChatImportSource, readonly string[]> = {
  claude: ['json', 'jsonl'],
  codex: ['jsonl'],
  opencode: ['json'],
  cursor: ['md', 'jsonl'],
  antigravity: ['jsonl'],
  gemini: ['json', 'jsonl'],
};

export function isChatImportSource(value: unknown): value is ChatImportSource {
  return typeof value === 'string' && Object.hasOwn(CHAT_IMPORT_LABELS, value);
}
export interface ImportedChatOrigin {
  source: ChatImportSource;
  format: ChatImportFormat;
  externalId: string;
  importedAt: number;
}
export interface ChatImportCandidate {
  id: string;
  source: ChatImportSource;
  format: ChatImportFormat;
  title: string;
  createdAt: number;
  messageCount: number;
  toolCount: number;
  alreadyImported: boolean;
}
export interface ChatImportPreview {
  batchId: string;
  expiresAt: number;
  candidates: ChatImportCandidate[];
  warnings: string[];
  fileCount: number;
}
export interface ChatImportResult {
  importedThreadIds: string[];
  skipped: number;
  warnings?: string[];
}
export interface ChatImportsAPI {
  choose(options: { source: ChatImportSource; mode: 'files' | 'folder' }): Promise<ChatImportPreview | null>;
  importDefaults(options: { source: ChatImportSource; projectId: string }): Promise<ChatImportResult | null>;
  commit(options: { batchId: string; ids: string[]; projectId: string }): Promise<ChatImportResult>;
  discard(batchId: string): Promise<void>;
}

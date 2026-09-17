import type { AccessMode, ToolDefinition, ToolTier } from '../api/types';
import type { McpTool } from './mcp';

/**
 * Tools that only observe: they read files, search, or report. Safe to run in any mode.
 * Anything not listed here is treated as changing something, which is the safer default
 * for a server we have not classified yet.
 */
const READ_TOOLS = new Set([
  // Antimatter's own server (mcp/tools/*).
  'workspace_info',
  'read_file',
  'list_directory',
  'find_files',
  'search_text',
  'file_info',
  'git_status',
  'git_log',
  'git_diff',
  'scan_secrets',
  'scan_code',
  'list_patterns',
  'fetch_text',
  // Served by the app itself. Starting an agent, or waiting for one, changes nothing by itself:
  // every call the agent makes is gated by the conversation's own permissions, which it never
  // exceeds.
  'start_agent',
  'wait_for_agents',

  // Beholder servers, when they are enabled.
  'audio_list_voices',
  'coding_workspace_info',
  'coding_git_log',
  'coding_git_diff',
  'coding_search_codebase',
  'coding_find_files',
  'coding_read_file',
  'discord_list_projects',
  'image_list_models',
  'memory_list',
  'memory_read',
  'memory_search',
  'notebook_list_sections',
  'notebook_list',
  'notebook_read',
  'notebook_search',
  'notebook_get_today',
  'rag_search',
  'rag_list_namespaces',
  'rag_stats',
  'recon_file_info',
  'recon_strings',
  'recon_hexdump',
  'recon_disasm',
  'recon_check_tools',
  'security_scan_file',
  'security_scan_directory',
  'security_scan_inline',
  'security_get_scan',
  'security_list_scans',
  'security_list_patterns',
  'web_fetch',
  'web_fetch_text',
  'web_search',
]);

/** Runs arbitrary commands, or reaches out to somewhere we don't control. */
const DANGER_TOOLS = new Set([
  // Antimatter's own server.
  'run_command',
  'launch_program',
  'open_path',
  'http_request',

  // Beholder servers.
  'coding_run_command',
  'recon_run_command',
  'recon_http_request',
  'discord_post',
  'discord_post_release',
  'discord_post_status',
]);

/** Mutations that are understood well enough to expose to an unattended coding run. */
const WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'coding_write_file',
  'coding_edit_file',
  'coding_apply_patch',
]);

/**
 * Posting publishes to a channel other people read, which is not undoable by editing a file.
 * These ask every time, including under Full access.
 */
const ALWAYS_CONFIRM = new Set(['discord_post', 'discord_post_release', 'discord_post_status']);

export const tierOf = (toolName: string): ToolTier =>
  READ_TOOLS.has(toolName) ? 'read' : WRITE_TOOLS.has(toolName) ? 'write' : 'danger';

/**
 * Unattended runs get an explicit allowlist. A newly installed MCP tool must not become
 * auto-approved merely because nobody has classified its destructive or outward-facing side
 * effects yet.
 */
export const allowedUnattended = (toolName: string): boolean =>
  READ_TOOLS.has(toolName) ||
  WRITE_TOOLS.has(toolName) ||
  ['run_command', 'launch_program', 'coding_run_command'].includes(toolName);

export type Decision = 'allow' | 'ask' | 'deny';

export interface PolicyContext {
  mode: AccessMode;
  /**
   * Whether a person nominated the directory the tools are pointed at.
   *
   * The tools always have *a* working directory — a leftover, a default, or one the
   * orchestrator set for a run. A turn once rewrote this repository's README because the tools
   * happened to be aimed at it and nobody had said so. Reading an unnominated directory is
   * harmless; changing it is not, so writes wait for someone to say where they are.
   */
  workspaceConfirmed?: boolean;
}

export function decide(toolName: string, context: AccessMode | PolicyContext): Decision {
  const { mode, workspaceConfirmed = true } = typeof context === 'string' ? { mode: context } : context;
  const tier = tierOf(toolName);

  if (ALWAYS_CONFIRM.has(toolName)) return 'ask';
  if (tier === 'read') return 'allow';
  // Before permissions even come into it: a change needs a directory somebody chose.
  if (!workspaceConfirmed) return 'deny';
  if (mode === 'read') return 'deny';
  if (mode === 'full') return 'allow';
  return 'ask';
}

export const denialReason = (toolName: string, workspaceConfirmed = true, workspace?: string) =>
  workspaceConfirmed
    ? `Refused: ${toolName} would change things, and permissions are set to Read only. Switch to "Ask first" or "Full access" to let it run.`
    : `Refused: ${toolName} would change files in ${workspace ?? 'the current working directory'}, which nobody has chosen ` +
      `as the working directory — it was inherited. Confirm it, or pick another, from the permissions menu beside the composer. ` +
      `Reading is unaffected.`;

/** OpenAI function names allow [a-zA-Z0-9_-]; our server ids contain dots. */
const sanitize = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '_');

export interface ToolTarget {
  serverId: string;
  serverName: string;
  toolName: string;
}

export interface Toolset {
  definitions: ToolDefinition[];
  lookup: Map<string, ToolTarget>;
}

/** Turns the connected servers' enabled tools into function definitions plus a way back. */
export function buildToolset(enabled: { serverId: string; serverName: string; tool: McpTool }[]): Toolset {
  const definitions: ToolDefinition[] = [];
  const lookup = new Map<string, ToolTarget>();

  for (const { serverId, serverName, tool } of enabled) {
    const name = `${sanitize(serverId)}__${tool.name}`.slice(0, 64);
    if (lookup.has(name)) continue;

    lookup.set(name, { serverId, serverName, toolName: tool.name });
    definitions.push({
      type: 'function',
      function: {
        name,
        description: tool.description || tool.name,
        parameters: tool.inputSchema ?? { type: 'object', properties: {} },
      },
    });
  }

  return { definitions, lookup };
}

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
  // Showing the user a file they already have, opening a page in a panel, and asking a local
  // model what is in a picture. None of them changes anything; screenshot does, and is below.
  'preview_image',
  'preview_url',
  'look_at_image',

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
  // Saves a PNG into the workspace. Photographing one named window stays inside the job;
  // photographing the whole screen does not, and machineWide puts that to the person.
  'screenshot',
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

/** Tools whose argument is a command line. */
const COMMAND_TOOLS = new Set(['run_command', 'launch_program', 'coding_run_command']);

/** Where a command word starts: the beginning, or after a separator. Not after a quote. */
const AT_COMMAND = String.raw`(?:^|[;&|(\n` + '`' + String.raw`]\s*|\$\(\s*)`;

/**
 * Commands whose effects reach past the project — into the operating system, or into every
 * program the user runs — with why, in words the person asked about them can follow.
 *
 * The system prompt says these are the user's call, and that was not enough. Asked for a GIMP
 * clone, qwen3-coder-next-80b found Ubuntu's Pillow had no ImageTk. With full access it ran
 * apt-get, which failed only for want of root, and then pip install --break-system-packages, which
 * put Pillow 12.3 and an unrelated PyPI package called "tk" in front of every Python program on
 * the machine.
 */
const MACHINE_WIDE: ReadonlyArray<readonly [RegExp, string]> = [
  [/--break-system-packages\b/, "pip's --break-system-packages installs outside any virtual environment"],
  [new RegExp(`${AT_COMMAND}sudo\\s`), 'sudo runs it as root'],
  [
    new RegExp(
      `${AT_COMMAND}(?:(?:apt|apt-get|aptitude|snap|dnf|yum|zypper)\\s+(?:-\\S+\\s+)*` +
        '(?:install|reinstall|remove|purge|upgrade|dist-upgrade|full-upgrade|autoremove)\\b' +
        '|dpkg\\s+(?:-\\S+\\s+)*(?:-i|--install|-r|--remove|-P|--purge)\\b' +
        '|pacman\\s+-[A-Za-z]*[SRU])'
    ),
    "it changes the operating system's packages",
  ],
  [
    new RegExp(`${AT_COMMAND}(?:(?:npm|pnpm)\\s+(?:install|i|add)\\b[^;&|\\n]*\\s(?:-g|--global)\\b|yarn\\s+global\\s+add\\b)`),
    'it installs a package for the whole machine',
  ],
  [
    new RegExp(`${AT_COMMAND}(?:pip3?|python3?\\s+-m\\s+pip)\\s+install\\b[^;&|\\n]*\\s--user\\b`),
    'pip --user installs for every Python program the user runs',
  ],
];

/**
 * Why a call reaches past the project, or null when it stays inside it.
 *
 * Command lines are one way; the other is the camera. A screenshot of a window the model named
 * is a picture of the program it is working on. A screenshot with no window named is a picture
 * of the whole desktop — the mail client, the password manager, whatever else happens to be open
 * — and the file it writes into the project is then a copy of all of it. Full access was given
 * for the project, so that one is still the person's to allow.
 */
export function machineWide(toolName: string, args?: Record<string, unknown>): string | null {
  if (toolName === 'screenshot') {
    const window = typeof args?.window === 'string' ? args.window.trim() : '';
    return window ? null : 'it photographs the whole screen, not only this project';
  }
  if (!COMMAND_TOOLS.has(toolName)) return null;
  const command = typeof args?.command === 'string' ? args.command : '';
  return MACHINE_WIDE.find(([pattern]) => pattern.test(command))?.[1] ?? null;
}

/**
 * What a model is told when such a call did not run, so that it looks for the narrower way.
 *
 * The narrower way differs by tool, and advice for the wrong one is worse than none: a model
 * told to make a virtual environment after a declined screenshot will go and make one.
 */
export const machineWideAdvice = (why: string, toolName?: string): string => {
  const refused = `It was put to the user because it reaches past the project: ${why}.`;
  if (toolName === 'screenshot') {
    return (
      `${refused} Name the window you actually want in the window argument — the title of the program you ` +
      'launched — and it is photographed on its own, without the rest of the desktop and without being asked about.'
    );
  }
  return (
    `${refused} Keep what the work needs inside the project instead. For Python, make a virtual environment: ` +
    'python3 -m venv .venv, then .venv/bin/pip install <package>, and run the program with .venv/bin/python. ' +
    'If something only the system can provide is missing, tell the user what it is and why it is needed, and ' +
    'leave installing it to them.'
  );
};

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

export function decide(toolName: string, context: AccessMode | PolicyContext, args?: Record<string, unknown>): Decision {
  const { mode, workspaceConfirmed = true } = typeof context === 'string' ? { mode: context } : context;
  const tier = tierOf(toolName);

  if (ALWAYS_CONFIRM.has(toolName)) return 'ask';
  if (tier === 'read') return 'allow';
  // Before permissions even come into it: a change needs a directory somebody chose.
  if (!workspaceConfirmed) return 'deny';
  if (mode === 'read') return 'deny';
  // Full access is for the project. A change to the machine is still put to the person.
  if (mode === 'full') return machineWide(toolName, args) ? 'ask' : 'allow';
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

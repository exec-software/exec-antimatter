import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { McpServerConfig } from './mcpStore';
import * as store from './mcpStore';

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

interface Session {
  client: Client;
  transport: StdioClientTransport;
  serverInfo: { name?: string; version?: string } | null;
  tools: McpTool[];
}

const sessions = new Map<string, Session>();
const connecting = new Set<string>();
const errors = new Map<string, string>();

const toolsOf = (config: McpServerConfig, session: Session | undefined): McpTool[] => {
  const disabled = new Set(config.disabledTools ?? []);
  return (session?.tools ?? []).map((tool) => ({ ...tool, enabled: !disabled.has(tool.name) }));
};

const statusFor = (config: McpServerConfig): McpServerStatus => {
  const session = sessions.get(config.id);
  return {
    id: config.id,
    name: config.name,
    enabled: config.enabled,
    connected: !!session,
    connecting: connecting.has(config.id),
    error: errors.get(config.id) ?? null,
    serverInfo: session?.serverInfo ?? null,
    tools: toolsOf(config, session),
  };
};

export const statuses = (): McpServerStatus[] => store.list().map(statusFor);

async function readTools(client: Client): Promise<McpTool[]> {
  const listed = await client.listTools();
  return (listed.tools ?? []).map((tool) => ({
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: (tool.inputSchema ?? { type: 'object' }) as Record<string, unknown>,
    enabled: true,
  }));
}

export async function connect(id: string): Promise<McpServerStatus> {
  const config = store.list().find((entry) => entry.id === id);
  if (!config) throw new Error(`No MCP server named ${id}`);
  if (sessions.has(id)) return statusFor(config);

  connecting.add(id);
  errors.delete(id);
  try {
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: { ...(process.env as Record<string, string>), ...(config.env ?? {}) },
      stderr: 'ignore',
    });
    const client = new Client({ name: 'antimatter', version: '1.0.0' }, { capabilities: {} });
    await client.connect(transport);

    const session: Session = {
      client,
      transport,
      serverInfo: (client.getServerVersion() as { name?: string; version?: string } | undefined) ?? null,
      tools: await readTools(client),
    };
    sessions.set(id, session);
    return statusFor(config);
  } catch (error) {
    errors.set(id, (error as Error).message);
    return statusFor(config);
  } finally {
    connecting.delete(id);
  }
}

export async function disconnect(id: string): Promise<McpServerStatus | null> {
  const session = sessions.get(id);
  if (session) {
    sessions.delete(id);
    await session.client.close().catch(() => {});
  }
  const config = store.list().find((entry) => entry.id === id);
  return config ? statusFor(config) : null;
}

/** Connects every enabled server, in parallel; failures land in each server's status. */
export async function connectEnabled(): Promise<McpServerStatus[]> {
  await Promise.all(
    store
      .list()
      .filter((config) => config.enabled && !sessions.has(config.id))
      .map((config) => connect(config.id))
  );
  return statuses();
}

export async function refresh(id: string): Promise<McpServerStatus | null> {
  const session = sessions.get(id);
  if (session) session.tools = await readTools(session.client);
  const config = store.list().find((entry) => entry.id === id);
  return config ? statusFor(config) : null;
}

export interface ToolCallResult {
  ok: boolean;
  text: string;
  raw?: unknown;
}

export async function callTool(serverId: string, toolName: string, args: Record<string, unknown>): Promise<ToolCallResult> {
  const session = sessions.get(serverId);
  if (!session) return { ok: false, text: `${serverId} is not connected` };

  try {
    const result = await session.client.callTool({ name: toolName, arguments: args });
    // Tool results are content blocks; flatten the text ones for the model and the UI.
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content
      .map((block: { type?: string; text?: string }) =>
        block?.type === 'text' ? (block.text ?? '') : `[${block?.type ?? 'unknown'} content]`
      )
      .join('\n')
      .trim();
    return { ok: !result.isError, text: text || (result.isError ? 'tool reported an error' : ''), raw: result };
  } catch (error) {
    return { ok: false, text: (error as Error).message };
  }
}

/** Every tool the model may use right now: enabled tools on connected, enabled servers. */
export function enabledTools(): { serverId: string; serverName: string; tool: McpTool }[] {
  return store
    .list()
    .filter((config) => config.enabled)
    .flatMap((config) =>
      toolsOf(config, sessions.get(config.id))
        .filter((tool) => tool.enabled)
        .map((tool) => ({ serverId: config.id, serverName: config.name, tool }))
    );
}

export async function shutdown(): Promise<void> {
  const open = [...sessions.values()];
  sessions.clear();
  await Promise.all(open.map((session) => session.client.close().catch(() => {})));
}

/**
 * Antimatter's own MCP server.
 *
 * Speaks MCP over stdio and is spawned by the app (see src/main/mcpStore.ts). It uses the
 * low-level Server API with hand-written JSON Schema rather than the zod-based helper, so the
 * tool definitions the model sees are exactly what is written in mcp/tools/*.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ALL_TOOLS, toolsByName } from './tools/index';
import { workspaceRoot } from './workspace';

const server = new Server({ name: 'antimatter-tools', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: ALL_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const tool = toolsByName.get(request.params.name);
  if (!tool) {
    return { content: [{ type: 'text', text: `No tool named ${request.params.name}.` }], isError: true };
  }

  try {
    // The workspace is read per call, so picking a new directory takes effect without a restart
    // for everything except the environment the process was spawned with.
    const text = await tool.run((request.params.arguments ?? {}) as Record<string, any>, {
      workspace: workspaceRoot(),
      signal: extra.signal,
    });
    return { content: [{ type: 'text', text }] };
  } catch (error) {
    return { content: [{ type: 'text', text: (error as Error).message }], isError: true };
  }
});

async function main() {
  await server.connect(new StdioServerTransport());
  // stdout belongs to the protocol; anything we want to say goes to stderr.
  process.stderr.write(`antimatter-tools ready: ${ALL_TOOLS.length} tools, workspace ${workspaceRoot()}\n`);
}

main().catch((error) => {
  process.stderr.write(`antimatter-tools failed to start: ${(error as Error).message}\n`);
  process.exit(1);
});

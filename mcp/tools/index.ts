import type { ToolDef } from '../types';
import { fileTools } from './files';
import { gitTools } from './git';
import { securityTools } from './security';
import { shellTools } from './shell';
import { webTools } from './web';

/** Every tool Antimatter's own MCP server exposes, in the order they are listed to the model. */
export const ALL_TOOLS: ToolDef[] = [...fileTools, ...gitTools, ...securityTools, ...shellTools, ...webTools];

export const toolsByName = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));

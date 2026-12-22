import type { ToolDef } from '../types';
import { accessTools } from './access';
import { desktopTools } from './desktop';
import { fileTools } from './files';
import { gitTools } from './git';
import { goeticTools } from './goetic';
import { imageTools } from './images';
import { imageEditorTools } from './imageEditor';
import { audioEditorTools } from './audioEditor';
import { codeGraphTools } from './codeGraph';
import { modelStudioTools } from './modelStudio';
import { nibEngineTools } from './nibEngine';
import { movieTools } from './movie';
import { recoveryTools } from './recovery';
import { securityTools } from './security';
import { shellTools } from './shell';
import { webTools } from './web';
import { whiteboardTools } from './whiteboard';

/** Every tool Antimatter's own MCP server exposes, in the order they are listed to the model. */
export const ALL_TOOLS: ToolDef[] = [
  ...fileTools,
  ...codeGraphTools,
  ...accessTools,
  ...gitTools,
  ...goeticTools,
  ...securityTools,
  ...shellTools,
  ...desktopTools,
  ...imageTools,
  ...imageEditorTools,
  ...audioEditorTools,
  ...modelStudioTools,
  ...nibEngineTools,
  ...webTools,
  ...recoveryTools,
  ...whiteboardTools,
  ...movieTools,
];

export const toolsByName = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));

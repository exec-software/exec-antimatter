import type { ToolDef } from '../types';
import { str } from '../types';

/**
 * Asking the user to allow a folder outside the project.
 *
 * **This tool is advertised here and executed somewhere else.** Antimatter's main process
 * intercepts the call after the user approves it and performs the grant itself; the server never
 * runs the body below. That split is the whole design: a grant widens what every tool in this
 * server may touch, so a server able to write its own grant could lift its own boundary, and the
 * boundary would be decoration. The server can describe the request and nothing more.
 *
 * It exists because the alternative is worse. A write outside the project fails with a refusal
 * the model reads as final — it either abandons the task the user actually asked for, or quietly
 * writes somewhere inside the project that nobody wanted. Being able to ask turns a dead end
 * into the question the person was always going to be asked.
 */
export const accessTools: ToolDef[] = [
  {
    name: 'request_folder_access',
    description:
      'Ask the user to let the tools use a folder outside the current project for the rest of this session. ' +
      'Use it only when the user has asked for work in a specific place that file tools refused, naming that ' +
      'exact folder and why. The user is shown the request and may decline; approval lasts until Antimatter ' +
      'closes and applies to delegated agents too. It grants no other permission — a write still needs write access.',
    inputSchema: {
      type: 'object',
      properties: {
        path: str('Absolute path of the folder to request, e.g. /home/you/Downloads. It must already exist.'),
        reason: str('One line on what you were asked to do there, shown to the user with the request.'),
      },
      required: ['path'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(): Promise<string> {
      // Unreachable through Antimatter, which intercepts the call. Anything else driving this
      // server directly is told plainly that it cannot grant itself anything.
      throw new Error(
        'request_folder_access is granted by Antimatter, not by this server. It cannot be performed here.'
      );
    },
  },
];

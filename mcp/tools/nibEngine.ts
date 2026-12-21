import { bool, num, str, type ToolDef } from '../types';

/**
 * What Atoma may do with a Nib workspace: read it.
 *
 * There is no tool here that starts a build, launches the game or runs a smoke test. That is the
 * point rather than an omission — the engine build is tens of minutes of every core on the
 * machine, and a smoke test starts real engine processes that open windows and bind ports. Those
 * begin with a person's click in the 3D Studio panel's sibling, the Nib Engine panel.
 *
 * What Atoma can do is everything up to that click: say which stage is stale and why, read the
 * output of the build you just ran, and point at the file and line a compiler complained about.
 * In practice that is most of the work — the click is rarely the hard part.
 */

const unavailable = async () => {
  throw new Error('This tool must run through the Antimatter application, which owns the Nib workspace.');
};

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export const nibEngineTools: ToolDef[] = [
  {
    name: 'nib_workspace_status',
    annotations: readOnly,
    description:
      'Summarise the open Nib workspace: its targets, each target\'s recorded version, and where every build stage stands (up to date, out of date, never built) with the reason. Start here to answer "what needs rebuilding". Returns no workspace when the open folder does not declare nib.workspace.nildata.',
    inputSchema: { type: 'object', properties: {} },
    run: unavailable,
  },
  {
    name: 'nib_target_status',
    annotations: readOnly,
    description:
      'One target in full: its directory, NIL project, recorded version, every declared stage with its command, artifacts, watched sources and freshness, and every declared launch. Use when nib_workspace_status shows something stale and you need to know what rebuilding it would involve.',
    inputSchema: {
      type: 'object',
      properties: { targetId: str('The target id, as nib_workspace_status lists it.') },
      required: ['targetId'],
    },
    run: unavailable,
  },
  {
    name: 'nib_pipeline_state',
    annotations: readOnly,
    description:
      'What is building or running now, and the recent runs with their exit codes and error counts. Output itself is not included; read it with nib_run_output. Also reports why a start would currently be refused.',
    inputSchema: { type: 'object', properties: {} },
    run: unavailable,
  },
  {
    name: 'nib_run_output',
    annotations: readOnly,
    description:
      'The output and parsed diagnostics of one run, newest lines last. Diagnostics carry file, line and message where the workspace\'s declared patterns captured them. Use this to diagnose a failed build: read the diagnostics first, and the raw output only if they do not explain it.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: str('A run id from nib_pipeline_state. Defaults to the most recent run.'),
        offset: num('First output line to return, from 0. Default returns the last lines.'),
        limit: num('How many output lines to return, up to 400. Default 120.'),
        diagnosticsOnly: bool('Return only the parsed diagnostics and omit the raw output.'),
      },
    },
    run: unavailable,
  },
];

export const NIB_ENGINE_TOOL_NAMES = nibEngineTools.map((tool) => tool.name);

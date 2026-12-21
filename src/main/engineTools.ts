/**
 * The handler behind Atoma's Nib workspace tools.
 *
 * Everything here reads. The descriptions in `mcp/tools/nibEngine.ts` say so, and this is the
 * side that has to keep the promise: there is no code path from a tool call to a spawned process.
 */

import { describeFreshness, type EngineWorkspace, type PipelineRun, type TargetState } from '../api/engineWorkspace';
import { NIB_ENGINE_TOOL_NAMES } from '../../mcp/tools/nibEngine';
import type { EnginePipelineService } from './enginePipeline';

export { NIB_ENGINE_TOOL_NAMES };

const DEFAULT_LINES = 120;
const MAX_LINES = 400;

export interface EngineToolDependencies {
  workspace(): {
    workspace: EngineWorkspace | null; error: string | null; searched: string;
    openedAt: string; levelsUp: number; suggestedTargetId: string | null;
  };
  targetState(targetId: string): TargetState | null;
  pipeline: EnginePipelineService;
}

/** The same sentence everywhere, so an agent learns one thing rather than four. */
const NO_WORKSPACE = (load: { error: string | null; searched: string; openedAt: string }): string => JSON.stringify({
  workspace: null,
  reason: load.error
    ? `The manifest could not be read: ${load.error}`
    : 'Neither the open folder nor any directory above it declares a Nib workspace.',
  lookedFor: load.searched || 'nib.workspace.nildata',
  openedAt: load.openedAt || null,
  guidance: 'A Nib workspace is a checkout holding nib.workspace.nildata. Antimatter looks in the open folder and climbs to its ancestors, so opening a game inside the checkout is enough.',
}, null, 2);

/**
 * Builds are started by a person, and an agent that does not know this keeps trying.
 *
 * Carried on every status answer rather than only on a refusal: by the time a refusal arrives the
 * model has usually already decided what it was going to do and spent a turn on it.
 */
const POLICY = 'Builds, launches and smoke tests are started by the person in the Nib Engine panel. No tool here starts one. Report what is stale and what you would run, and let them click it.';

export function engineToolHandler(deps: EngineToolDependencies) {
  const requireWorkspace = (): EngineWorkspace => {
    const load = deps.workspace();
    if (!load.workspace) throw new Error(NO_WORKSPACE(load));
    return load.workspace;
  };

  const runSummary = (run: PipelineRun) => ({
    id: run.id,
    target: run.targetId,
    what: run.what,
    label: run.label,
    phase: run.phase,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    exitCode: run.exitCode,
    errors: run.diagnostics.filter((entry) => entry.severity === 'error').length,
    warnings: run.diagnostics.filter((entry) => entry.severity === 'warning').length,
    outputLines: run.output.length,
    outputTruncated: run.outputTruncated,
    error: run.error,
  });

  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    if (!NIB_ENGINE_TOOL_NAMES.includes(name)) throw new Error(`Unknown Nib workspace tool: ${name}.`);

    if (name === 'nib_workspace_status') {
      const load = deps.workspace();
      if (!load.workspace) return NO_WORKSPACE(load);
      const workspace = load.workspace;
      return JSON.stringify({
        workspace: {
          name: workspace.name,
          description: workspace.description,
          root: workspace.root,
          manifest: workspace.manifestPath,
          // The open folder may be below the manifest. Said plainly, because every path in the
          // answer is relative to the manifest's directory rather than to where you are.
          openedAt: load.openedAt,
          foundAbove: load.levelsUp > 0
            ? `The manifest is ${load.levelsUp} director${load.levelsUp === 1 ? 'y' : 'ies'} above the open folder. Paths below are relative to its directory.`
            : null,
          openFolderIsIn: load.suggestedTargetId,
          sharedStages: workspace.shared.map((stage) => ({ id: stage.id, label: stage.label, estimate: stage.estimate })),
        },
        targets: workspace.targets.map((target) => {
          const state = deps.targetState(target.id);
          return {
            id: target.id,
            name: target.name,
            description: target.description,
            version: state?.version.version ?? null,
            versionGate: state?.version.gate ?? 'unknown',
            present: state?.directory !== null,
            stages: (state?.stages ?? []).map((stage) => ({
              id: stage.stageId,
              freshness: stage.freshness,
              detail: describeFreshness(stage),
              blockedBy: stage.blockedBy,
            })),
          };
        }),
        policy: POLICY,
      }, null, 2);
    }

    if (name === 'nib_target_status') {
      const workspace = requireWorkspace();
      const id = typeof args.targetId === 'string' ? args.targetId : '';
      const target = workspace.targets.find((entry) => entry.id === id);
      if (!target) {
        throw new Error(`This workspace declares no target "${id}". It declares: ${workspace.targets.map((entry) => entry.id).join(', ')}.`);
      }
      const state = deps.targetState(target.id);
      const stageById = new Map((state?.stages ?? []).map((stage) => [stage.stageId, stage]));
      return JSON.stringify({
        target: {
          id: target.id,
          name: target.name,
          description: target.description,
          directory: state?.directory ?? null,
          nilProject: state?.nilProject ?? null,
          engineProject: target.engineProject,
          version: state?.version ?? null,
        },
        stages: [...workspace.shared, ...target.stages].map((stage) => {
          const live = stageById.get(stage.id);
          return {
            id: stage.id,
            label: stage.label,
            description: stage.description,
            shared: workspace.shared.some((entry) => entry.id === stage.id),
            command: stage.command.join(' '),
            estimate: stage.estimate,
            requires: stage.requires,
            produces: stage.produces,
            watches: stage.watches,
            options: stage.options.map((option) => `${option.name}=${option.value} (${option.minimum}–${option.maximum})`),
            freshness: live?.freshness ?? 'unknown',
            detail: live ? describeFreshness(live) : 'Not evaluated.',
            blockedBy: live?.blockedBy ?? [],
          };
        }),
        launches: target.launches.map((launch) => ({
          id: launch.id,
          label: launch.label,
          description: launch.description,
          kind: launch.kind,
          command: launch.command.join(' '),
          acceptsArguments: launch.acceptsArguments,
        })),
        policy: POLICY,
      }, null, 2);
    }

    if (name === 'nib_pipeline_state') {
      const state = deps.pipeline.state();
      return JSON.stringify({
        active: state.active ? runSummary(state.active) : null,
        recent: state.recent.map(runSummary),
        blocked: state.blocked,
        policy: POLICY,
      }, null, 2);
    }

    // nib_run_output
    const state = deps.pipeline.state();
    const requested = typeof args.runId === 'string' ? args.runId : null;
    const run = requested
      ? deps.pipeline.run(requested)
      : state.active ?? state.recent[0] ?? null;
    if (!run) {
      throw new Error(requested
        ? `No run "${requested}" is held. Runs are kept for the current session only.`
        : 'Nothing has been built or run in this session yet.');
    }

    const diagnostics = run.diagnostics.map((entry) => ({
      severity: entry.severity,
      at: entry.file ? `${entry.file}${entry.line !== null ? `:${entry.line}` : ''}${entry.column !== null ? `:${entry.column}` : ''}` : null,
      message: entry.message,
    }));

    if (args.diagnosticsOnly === true) {
      return JSON.stringify({ run: runSummary(run), diagnostics, policy: POLICY }, null, 2);
    }

    const limit = typeof args.limit === 'number' && Number.isSafeInteger(args.limit)
      ? Math.min(Math.max(args.limit, 1), MAX_LINES) : DEFAULT_LINES;
    // No offset means the end of the log, which is where a failure is.
    const offset = typeof args.offset === 'number' && Number.isSafeInteger(args.offset) && args.offset >= 0
      ? Math.min(args.offset, run.output.length)
      : Math.max(0, run.output.length - limit);
    const slice = run.output.slice(offset, offset + limit);

    return JSON.stringify({
      run: runSummary(run),
      diagnostics,
      output: {
        from: offset,
        to: offset + slice.length,
        total: run.output.length,
        truncated: run.outputTruncated,
        lines: slice,
      },
      policy: POLICY,
    }, null, 2);
  };
}

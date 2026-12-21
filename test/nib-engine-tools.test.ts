import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ALL_TOOLS } from '../mcp/tools';
import { NIB_ENGINE_TOOL_NAMES, nibEngineTools } from '../mcp/tools/nibEngine';
import { parseEngineWorkspace, type EngineWorkspace } from '../src/api/engineWorkspace';
import { EnginePipelineService, type Spawner } from '../src/main/enginePipeline';
import { engineToolHandler } from '../src/main/engineTools';
import { targetState } from '../src/main/engineWorkspace';

/**
 * Atoma's side of the Nib workspace.
 *
 * The single most important property here is a negative one: no tool on this surface can start a
 * build, a launch or a smoke test. That is a promise made in the tool descriptions, and the test
 * that matters is the one that would fail if someone later added a convenient `nib_build`.
 */

const MANIFEST = `nildata 1
object
  schema is "nib.workspace.v1"
  name is "Nib"
  description is "Execute Software's engine."
  shared is an array
    item is an object
      id is "engine"
      label is "Nib engine"
      description is "The long one."
      command is an array
        item is "devel/build-engine.sh"
      end array
      produces is an array
        item is "engine/bin/engine"
      end array
      watches is an array
        item is "engine/core"
      end array
      estimate is "20-45 min"
      options is an array
        item is an object
          name is "JOBS"
          minimum is 1
          maximum is 16
          value is 6
        end object
      end array
    end object
  end array
  targets is an array
    item is an object
      id is "game"
      name is "Game"
      description is "The lead game."
      directory is "game"
      versionFile is "VERSION"
      nilProject is "nil.project.nildata"
      stages is an array
        item is an object
          id is "matrix"
          label is "Matrix"
          command is an array
            item is "devel/build-matrix.sh"
          end array
          produces is an array
            item is "game/bin/game.nil"
          end array
          watches is an array
            item is "game/matrix"
          end array
          requires is an array
            item is "engine"
          end array
          estimate is "1-4 min"
        end object
      end array
      launches is an array
        item is an object
          id is "play"
          label is "Play"
          kind is "client"
          command is an array
            item is "devel/run.sh"
          end array
          acceptsArguments is true
        end object
      end array
    end object
    item is an object
      id is "other"
      name is "Other"
      directory is "other"
    end object
  end array
  diagnostics is an array
    item is an object
      id is "matrix-error"
      severity is "error"
      pattern is "^(\\\\S+\\\\.matrix):(\\\\d+):(\\\\d+): (.+)$"
      file is 1
      line is 2
      column is 3
      message is 4
    end object
    item is an object
      id is "matrix-warning"
      severity is "warning"
      pattern is "^WARN (.+)$"
      message is 1
    end object
  end array
end object
`;

function fixture(t: test.TestContext, options: {
  empty?: boolean; broken?: boolean; spawner?: Spawner;
  openedAt?: string; levelsUp?: number; suggestedTargetId?: string | null;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-nib-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'devel'), { recursive: true });
  for (const name of ['build-engine.sh', 'build-matrix.sh', 'run.sh']) {
    writeFileSync(join(root, 'devel', name), '#!/bin/sh\n');
  }
  mkdirSync(join(root, 'game'), { recursive: true });
  writeFileSync(join(root, 'game', 'VERSION'), 'v44\n');
  mkdirSync(join(root, 'game', 'matrix'), { recursive: true });
  writeFileSync(join(root, 'game', 'matrix', 'main.matrix'), 'x');

  const workspace: EngineWorkspace | null = options.empty
    ? null
    : parseEngineWorkspace(MANIFEST, root, join(root, 'nib.workspace.nildata'));

  const pipeline = new EnginePipelineService({
    workspace: () => workspace,
    spawner: options.spawner ?? (async (_request, output) => {
      output('game/matrix/main.matrix:12:3: expected an expression\n');
      output('WARN an unused binding\n');
      output('ninja: build stopped.\n');
      return 1;
    }),
  });
  t.after(() => { void pipeline.stopAndDrain(100); });

  const handler = engineToolHandler({
    workspace: () => ({
      workspace,
      error: options.broken ? 'targets must be an array (line 4)' : null,
      searched: join(root, 'nib.workspace.nildata'),
      openedAt: options.openedAt ?? root,
      levelsUp: options.levelsUp ?? 0,
      suggestedTargetId: options.suggestedTargetId ?? null,
    }),
    targetState: (id) => {
      const target = workspace?.targets.find((entry) => entry.id === id);
      return workspace && target ? targetState(workspace, target) : null;
    },
    pipeline,
  });
  return { root, handler, pipeline };
}

// ------------------------------------------------------------------- the promise

test('no tool on this surface can start a build, a launch or anything else', () => {
  // The guarantee the panel's whole policy rests on. If a start tool is ever added, this fails.
  for (const tool of nibEngineTools) {
    assert.equal(tool.annotations.readOnlyHint, true, `${tool.name} is not declared read-only`);
    assert.equal(tool.annotations.destructiveHint, false, tool.name);
    assert.equal(tool.annotations.openWorldHint, false, `${tool.name} should not reach outside the workspace`);
  }
  const forbidden = /build|launch|run_|start|cancel|install|clean/;
  const offenders = NIB_ENGINE_TOOL_NAMES.filter((name) => forbidden.test(name.replace('nib_run_output', '')));
  assert.deepEqual(offenders, [], 'a tool name suggests it starts something');
});

test('every declaration is advertised and refuses to run outside the application', async () => {
  for (const name of NIB_ENGINE_TOOL_NAMES) {
    assert.ok(ALL_TOOLS.some((tool) => tool.name === name), `${name} is not advertised by the MCP server`);
  }
  for (const tool of nibEngineTools) {
    await assert.rejects(() => tool.run({}, { workspace: '/tmp' }), /must run through the Antimatter application/);
  }
});

test('an unknown tool name says it is unknown', async (t) => {
  const { handler } = fixture(t);
  await assert.rejects(() => handler('nib_build_everything', {}), /Unknown Nib workspace tool/);
});

// ------------------------------------------------------------------- reading

test('the workspace summary names every target, its version and its stage freshness', async (t) => {
  const { handler } = fixture(t);
  const result = JSON.parse(await handler('nib_workspace_status', {}));
  assert.equal(result.workspace.name, 'Nib');
  assert.deepEqual(result.workspace.sharedStages, [{ id: 'engine', label: 'Nib engine', estimate: '20-45 min' }]);
  assert.deepEqual(result.targets.map((target: { id: string }) => target.id), ['game', 'other']);

  const game = result.targets[0];
  assert.equal(game.version, 'v44');
  assert.equal(game.versionGate, 'unknown', 'a read never runs the gate');
  // Nothing has been built in this fixture, so both stages are missing their artifacts.
  assert.deepEqual(
    game.stages.map((stage: { id: string; freshness: string }) => [stage.id, stage.freshness]),
    [['engine', 'missing'], ['matrix', 'missing']],
  );
  assert.match(game.stages[1].detail, /game\/bin\/game\.nil does not exist/);
  assert.deepEqual(game.stages[1].blockedBy, ['engine']);
});

test('the status says when the manifest came from above the open folder', async (t) => {
  const atRoot = fixture(t);
  const flat = JSON.parse(await atRoot.handler('nib_workspace_status', {}));
  assert.equal(flat.workspace.foundAbove, null, 'nothing to disclose when it is the open folder');
  assert.equal(flat.workspace.openFolderIsIn, null);

  const nested = fixture(t, { levelsUp: 2, openedAt: '/w/game/matrix', suggestedTargetId: 'game' });
  const climbed = JSON.parse(await nested.handler('nib_workspace_status', {}));
  // Every path in the answer is relative to the manifest, so where it came from has to be said.
  assert.match(climbed.workspace.foundAbove, /2 directories above the open folder/);
  assert.equal(climbed.workspace.openedAt, '/w/game/matrix');
  assert.equal(climbed.workspace.openFolderIsIn, 'game');

  const one = fixture(t, { levelsUp: 1, suggestedTargetId: 'game' });
  const singular = JSON.parse(await one.handler('nib_workspace_status', {}));
  assert.match(singular.workspace.foundAbove, /1 directory above/);
});

test('a target that does not exist on disk is reported as absent rather than omitted', async (t) => {
  const { handler } = fixture(t);
  const result = JSON.parse(await handler('nib_workspace_status', {}));
  assert.equal(result.targets[0].present, true);
  assert.equal(result.targets[1].present, false, 'the "other" directory was never created');
});

test('a target status carries the commands, artifacts and sources, so a plan can be described', async (t) => {
  const { handler } = fixture(t);
  const result = JSON.parse(await handler('nib_target_status', { targetId: 'game' }));
  assert.equal(result.target.name, 'Game');
  assert.match(result.target.nilProject ?? '', /nil\.project\.nildata$/);
  const [engine, matrix] = result.stages;
  assert.equal(engine.shared, true);
  assert.equal(engine.command, 'devel/build-engine.sh');
  assert.deepEqual(engine.options, ['JOBS=6 (1–16)']);
  assert.equal(matrix.shared, false);
  assert.deepEqual(matrix.requires, ['engine']);
  assert.deepEqual(matrix.produces, ['game/bin/game.nil']);
  assert.deepEqual(matrix.watches, ['game/matrix']);
  assert.deepEqual(result.launches, [{
    id: 'play', label: 'Play', description: '', kind: 'client', command: 'devel/run.sh', acceptsArguments: true,
  }]);
});

test('asking for a target that is not declared lists the ones that are', async (t) => {
  const { handler } = fixture(t);
  await assert.rejects(
    () => handler('nib_target_status', { targetId: 'nibz' }),
    /no target "nibz"\. It declares: game, other\./,
  );
  await assert.rejects(() => handler('nib_target_status', {}), /no target ""/);
});

test('every answer carries the policy, so an agent is not told only when it is refused', async (t) => {
  const { handler } = fixture(t);
  for (const [name, args] of [
    ['nib_workspace_status', {}],
    ['nib_target_status', { targetId: 'game' }],
    ['nib_pipeline_state', {}],
  ] as const) {
    const result = JSON.parse(await handler(name, args));
    assert.match(result.policy, /started by the person in the Nib Engine panel/, name);
  }
});

// ------------------------------------------------------------------- absent workspace

test('with no workspace, the answer says where it looked and what to open', async (t) => {
  const { handler } = fixture(t, { empty: true });
  const result = JSON.parse(await handler('nib_workspace_status', {}));
  assert.equal(result.workspace, null);
  assert.match(result.reason, /Neither the open folder nor any directory above it declares a Nib workspace/);
  assert.match(result.lookedFor, /nib\.workspace\.nildata$/);
  assert.match(result.guidance, /climbs to its ancestors/);
});

test('a manifest that failed to parse is reported as such, not as an absent workspace', async (t) => {
  const { handler } = fixture(t, { empty: true, broken: true });
  const result = JSON.parse(await handler('nib_workspace_status', {}));
  assert.match(result.reason, /could not be read: targets must be an array \(line 4\)/);
});

test('a target read with no workspace refuses with the same explanation', async (t) => {
  const { handler } = fixture(t, { empty: true });
  await assert.rejects(() => handler('nib_target_status', { targetId: 'game' }), /nor any directory above it declares a Nib workspace/);
});

// ------------------------------------------------------------------- runs

test('with nothing run yet, the state is empty and reading output says so', async (t) => {
  const { handler } = fixture(t);
  const state = JSON.parse(await handler('nib_pipeline_state', {}));
  assert.equal(state.active, null);
  assert.deepEqual(state.recent, []);
  assert.equal(state.blocked, null);
  await assert.rejects(() => handler('nib_run_output', {}), /Nothing has been built or run in this session yet/);
});

test('a finished run is summarised with its error counts but not its output', async (t) => {
  const { handler, pipeline } = fixture(t);
  await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  const state = JSON.parse(await handler('nib_pipeline_state', {}));
  assert.equal(state.recent.length, 1);
  const [run] = state.recent;
  assert.equal(run.phase, 'failed');
  assert.equal(run.exitCode, 1);
  assert.equal(run.errors, 1);
  assert.equal(run.warnings, 1);
  assert.equal(run.outputLines, 3);
  assert.equal('output' in run, false, 'output is read separately, not carried in every state answer');
});

test('output defaults to the most recent run and its last lines, where a failure is', async (t) => {
  const { handler, pipeline } = fixture(t);
  await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  const result = JSON.parse(await handler('nib_run_output', {}));
  assert.equal(result.run.phase, 'failed');
  assert.deepEqual(result.output.lines, [
    'game/matrix/main.matrix:12:3: expected an expression',
    'WARN an unused binding',
    'ninja: build stopped.',
  ]);
  assert.deepEqual(result.output, { from: 0, to: 3, total: 3, truncated: false, lines: result.output.lines });
  assert.deepEqual(result.diagnostics, [
    { severity: 'error', at: 'game/matrix/main.matrix:12:3', message: 'expected an expression' },
    { severity: 'warning', at: null, message: 'an unused binding' },
  ]);
});

test('diagnostics can be read without the log, which is the usual case', async (t) => {
  const { handler, pipeline } = fixture(t);
  await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  const result = JSON.parse(await handler('nib_run_output', { diagnosticsOnly: true }));
  assert.equal(result.diagnostics.length, 2);
  assert.equal('output' in result, false);
});

test('output paginates, and a limit beyond the maximum is clamped rather than refused', async (t) => {
  const { handler, pipeline } = fixture(t);
  await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  const middle = JSON.parse(await handler('nib_run_output', { offset: 1, limit: 1 }));
  assert.deepEqual(middle.output, { from: 1, to: 2, total: 3, truncated: false, lines: ['WARN an unused binding'] });

  const clamped = JSON.parse(await handler('nib_run_output', { offset: 0, limit: 9999 }));
  assert.equal(clamped.output.lines.length, 3);
  const past = JSON.parse(await handler('nib_run_output', { offset: 99 }));
  assert.deepEqual(past.output.lines, [], 'an offset past the end is empty rather than an error');
});

test('a run id that is not held is refused, and says why it might not be', async (t) => {
  const { handler } = fixture(t);
  await assert.rejects(
    () => handler('nib_run_output', { runId: 'run-00000000' }),
    /No run "run-00000000" is held\. Runs are kept for the current session only\./,
  );
});

test('a specific run can be read back by id', async (t) => {
  const { handler, pipeline } = fixture(t);
  const [first] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  await pipeline.startStage({ targetId: 'game', stageId: 'engine' });
  const result = JSON.parse(await handler('nib_run_output', { runId: first.id }));
  assert.equal(result.run.id, first.id);
  assert.equal(result.run.what, 'matrix');
});

test('while something runs the state names it, and says why a start would be refused', async (t) => {
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { handler, pipeline } = fixture(t, { spawner: async () => { await gate; return 0; } });

  const started = pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  await new Promise((done) => { setTimeout(done, 10); });

  const during = JSON.parse(await handler('nib_pipeline_state', {}));
  assert.equal(during.active.label, 'Game · Matrix');
  assert.equal(during.active.phase, 'running');
  assert.deepEqual(during.recent, [], 'the active run is not also listed as recent');
  assert.match(during.blocked, /still running\. One at a time/);

  release!();
  await started;

  const after = JSON.parse(await handler('nib_pipeline_state', {}));
  assert.equal(after.active, null);
  assert.equal(after.recent.length, 1);
  assert.equal(after.recent[0].phase, 'done');
  assert.equal(after.blocked, null);
});

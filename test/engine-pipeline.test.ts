import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseEngineWorkspace, type EngineWorkspace, type PipelineState } from '../src/api/engineWorkspace';
import { EnginePipelineService, matchDiagnostics, type SpawnRequest, type Spawner } from '../src/main/enginePipeline';

/**
 * The runner, driven with a spawner that returns instead of compiling.
 *
 * What is actually worth testing here is the sequencing and the refusals: that a chain stops at
 * the first failure instead of compiling against stale output, that a second start is refused
 * while one is running, and that cancelling says what it left behind. A real build would take
 * longer than the rest of the suite and prove none of it.
 */

const MANIFEST = `nildata 1
object
  schema is "nib.workspace.v1"
  name is "Nib"
  shared is an array
    item is an object
      id is "engine"
      label is "Nib engine"
      command is an array
        item is "devel/build-engine.sh"
      end array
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
      directory is "game"
      stages is an array
        item is an object
          id is "matrix"
          label is "Matrix"
          command is an array
            item is "devel/build-matrix.sh"
          end array
          requires is an array
            item is "engine"
          end array
        end object
        item is an object
          id is "extension"
          label is "Native extension"
          command is an array
            item is "devel/build-extension.sh"
          end array
          requires is an array
            item is "engine"
            item is "matrix"
          end array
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
        item is an object
          id is "editor"
          label is "Open in editor"
          kind is "editor"
          command is an array
            item is "devel/run.sh"
            item is "--editor"
          end array
        end object
      end array
    end object
  end array
  diagnostics is an array
    item is an object
      id is "matrix-warning"
      severity is "warning"
      pattern is "^(\\\\S+\\\\.matrix):(\\\\d+):(\\\\d+): (warning\\\\b.*)$"
      file is 1
      line is 2
      column is 3
      message is 4
    end object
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
      id is "engine-error"
      severity is "error"
      pattern is "^ERROR: (.+)$"
      message is 1
    end object
    item is an object
      id is "engine-location"
      severity is "error"
      pattern is "^ *at: .*\\\\((\\\\S+):(\\\\d+)\\\\)$"
      file is 1
      line is 2
      base is "engine"
    end object
  end array
end object
`;

/*
 * Every declared program must resolve to a real file, so the fixture answers path questions
 * without a filesystem: the resolver only needs `existsSync` to agree, and these tests are about
 * what runs in what order rather than about path containment, which engine-workspace covers.
 */
const workspace = (): EngineWorkspace => parseEngineWorkspace(MANIFEST, '/w', '/w/nib.workspace.nildata');

/*
 * The resolver checks the filesystem, so the declared programs have to exist. Created once for
 * the file: these tests are about what runs in what order, and path containment is covered by
 * engine-workspace.test.ts.
 */
const root = mkdtempSync(join(tmpdir(), 'antimatter-pipeline-'));
mkdirSync(join(root, 'devel'), { recursive: true });
for (const name of ['build-engine.sh', 'build-matrix.sh', 'build-extension.sh', 'run.sh']) {
  writeFileSync(join(root, 'devel', name), '#!/bin/sh\n');
}
test.after(() => rmSync(root, { recursive: true, force: true }));

const rooted = (): EngineWorkspace => parseEngineWorkspace(MANIFEST, root, join(root, 'nib.workspace.nildata'));

function service(t: test.TestContext, spawner: Spawner, onState?: (state: PipelineState) => void) {
  const ws = rooted();
  const instance = new EnginePipelineService({ workspace: () => ws, spawner, notify: onState });
  t.after(() => { void instance.stopAndDrain(100); });
  return instance;
}

/**
 * Wait for cancellation, including the case where it has already happened.
 *
 * Subscribing to an already-aborted signal registers a listener that will never fire, and an
 * `await` on that promise holds nothing open — the event loop empties and the process exits
 * mid-test. `spawnProcess` checks `aborted` first for the same reason.
 */
const untilAborted = (signal: AbortSignal): Promise<void> => (signal.aborted
  ? Promise.resolve()
  : new Promise<void>((done) => { signal.addEventListener('abort', () => done(), { once: true }); }));

// ------------------------------------------------------------------------ diagnostics

test('a declared pattern turns an output line into a located diagnostic', () => {
  const ws = workspace();
  const [found] = matchDiagnostics('game/matrix/world.matrix:42:9: expected an expression', ws.diagnostics);
  assert.deepEqual(
    { severity: found.severity, file: found.file, line: found.line, column: found.column, message: found.message },
    { severity: 'error', file: 'game/matrix/world.matrix', line: 42, column: 9, message: 'expected an expression' },
  );
});

test('declaration order decides, so a warning is not read as an error', () => {
  const ws = workspace();
  const [found] = matchDiagnostics('game/matrix/world.matrix:7:1: warning: unused binding', ws.diagnostics);
  assert.equal(found.severity, 'warning');
  assert.equal(found.message, 'warning: unused binding');
});

test('a declared base makes a tool’s own relative paths resolvable', () => {
  const ws = workspace();
  const [found] = matchDiagnostics('   at: add_child (scene/main/node.cpp:1529)', ws.diagnostics);
  // The engine prints this relative to its own source root; without the base it points at nothing.
  assert.equal(found.file, 'engine/scene/main/node.cpp');
  assert.equal(found.line, 1529);
});

test('a pattern with no file capture still reports its message', () => {
  const ws = workspace();
  const [found] = matchDiagnostics('ERROR: Condition "p_what.is_empty()" is true.', ws.diagnostics);
  assert.equal(found.file, null);
  assert.equal(found.line, null);
  assert.equal(found.message, 'Condition "p_what.is_empty()" is true.');
});

test('one line yields one diagnostic even when two patterns could match it', () => {
  const ws = workspace();
  assert.equal(matchDiagnostics('game/matrix/a.matrix:1:1: warning: x', ws.diagnostics).length, 1);
});

test('lines that match nothing, and lines too long to be diagnostics, are ignored', () => {
  const ws = workspace();
  assert.deepEqual(matchDiagnostics('[ 42%] Building CXX object game.cpp.o', ws.diagnostics), []);
  assert.deepEqual(matchDiagnostics(`${'x'.repeat(3000)}.matrix:1:1: error`, ws.diagnostics), []);
});

// ------------------------------------------------------------------------ running

test('a build runs its command and reports success', async (t) => {
  const calls: SpawnRequest[] = [];
  const pipeline = service(t, async (request, output) => {
    calls.push(request);
    output('Built Matrix game and language.\n');
    return 0;
  });
  const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  assert.equal(run.phase, 'done');
  assert.equal(run.exitCode, 0);
  assert.deepEqual(run.output, ['Built Matrix game and language.']);
  assert.equal(calls.length, 1);
  assert.match(calls[0].executable, /devel\/build-matrix\.sh$/);
  assert.deepEqual(calls[0].args, [], 'declared arguments only; nothing is appended to a build');
});

test('prerequisites run in order, as separate entries rather than one opaque job', async (t) => {
  const ran: string[] = [];
  const pipeline = service(t, async (request) => {
    ran.push(request.executable.split('/').pop()!);
    return 0;
  });
  const runs = await pipeline.startStage({ targetId: 'game', stageId: 'extension', includePrerequisites: true });
  assert.deepEqual(ran, ['build-engine.sh', 'build-matrix.sh', 'build-extension.sh']);
  assert.deepEqual(runs.map((run) => run.what), ['engine', 'matrix', 'extension']);
  assert.ok(runs.every((run) => run.phase === 'done'));
  // Separate entries so a failure can be attributed without reading a combined log.
  assert.equal(new Set(runs.map((run) => run.id)).size, 3);
});

test('without prerequisites only the requested stage runs', async (t) => {
  const ran: string[] = [];
  const pipeline = service(t, async (request) => { ran.push(request.executable.split('/').pop()!); return 0; });
  await pipeline.startStage({ targetId: 'game', stageId: 'extension' });
  assert.deepEqual(ran, ['build-extension.sh']);
});

test('a failed prerequisite stops the chain, because the next stage would compile against it', async (t) => {
  const ran: string[] = [];
  const pipeline = service(t, async (request, output) => {
    const name = request.executable.split('/').pop()!;
    ran.push(name);
    if (name === 'build-matrix.sh') {
      output('game/matrix/world.matrix:42:9: expected an expression\n');
      return 1;
    }
    return 0;
  });
  const runs = await pipeline.startStage({ targetId: 'game', stageId: 'extension', includePrerequisites: true });
  assert.deepEqual(ran, ['build-engine.sh', 'build-matrix.sh']);
  assert.deepEqual(runs.map((run) => run.phase), ['done', 'failed']);
  assert.match(runs[1].error ?? '', /Exited with code 1; 1 error found in the output/);
  assert.equal(runs[1].diagnostics[0].file, 'game/matrix/world.matrix');
});

test('a failure with nothing the patterns recognised says only what it knows', async (t) => {
  const pipeline = service(t, async (_request, output) => { output('ninja: build stopped.\n'); return 2; });
  const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  assert.equal(run.error, 'Exited with code 2.');
  assert.deepEqual(run.diagnostics, []);
});

test('a process that cannot start is a failure, with the reason kept', async (t) => {
  const pipeline = service(t, async () => { throw new Error('EACCES: permission denied'); });
  const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  assert.equal(run.phase, 'failed');
  assert.match(run.error ?? '', /permission denied/);
});

// ------------------------------------------------------------------------ options

test('a declared option reaches the process as an environment value', async (t) => {
  const calls: SpawnRequest[] = [];
  const pipeline = service(t, async (request) => { calls.push(request); return 0; });
  await pipeline.startStage({ targetId: 'game', stageId: 'engine', options: { JOBS: 12 } });
  assert.deepEqual(calls[0].env, { JOBS: '12' });
});

test('an option outside its declared range is refused rather than clamped', async (t) => {
  const pipeline = service(t, async () => 0);
  await assert.rejects(
    () => pipeline.startStage({ targetId: 'game', stageId: 'engine', options: { JOBS: 64 } }),
    /JOBS must be a whole number from 1 to 16/,
  );
  await assert.rejects(
    () => pipeline.startStage({ targetId: 'game', stageId: 'engine', options: { JOBS: 1.5 } }),
    /whole number/,
  );
});

test('an option that is not supplied uses the manifest default', async (t) => {
  const calls: SpawnRequest[] = [];
  const pipeline = service(t, async (request) => { calls.push(request); return 0; });
  await pipeline.startStage({ targetId: 'game', stageId: 'engine' });
  assert.deepEqual(calls[0].env, { JOBS: '6' });
});

// ------------------------------------------------------------------------ launches

test('a launch appends the arguments it said it takes', async (t) => {
  const calls: SpawnRequest[] = [];
  const pipeline = service(t, async (request) => { calls.push(request); return 0; });
  await pipeline.startLaunch({ targetId: 'game', launchId: 'play', arguments: ['--', '--nib-play'] });
  assert.deepEqual(calls[0].args, ['--', '--nib-play']);
});

test('a launch that takes no arguments refuses them', async (t) => {
  const pipeline = service(t, async () => 0);
  await assert.rejects(
    () => pipeline.startLaunch({ targetId: 'game', launchId: 'editor', arguments: ['--headless'] }),
    /does not take extra arguments/,
  );
});

test('launch arguments are bounded and never carry a null byte', async (t) => {
  const pipeline = service(t, async () => 0);
  await assert.rejects(
    () => pipeline.startLaunch({ targetId: 'game', launchId: 'play', arguments: Array.from({ length: 40 }, () => '-x') }),
    /up to 32 extra arguments/,
  );
  await assert.rejects(
    () => pipeline.startLaunch({ targetId: 'game', launchId: 'play', arguments: ['ok\u0000injected'] }),
    /not valid/,
  );
});

// ------------------------------------------------------------------------ refusals

test('one at a time, and the refusal says why', async (t) => {
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const pipeline = service(t, async () => { await gate; return 0; });
  const first = pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  await assert.rejects(
    () => pipeline.startStage({ targetId: 'game', stageId: 'engine' }),
    /still running\. One at a time: these builds share the machine's cores/,
  );
  await assert.rejects(() => pipeline.startLaunch({ targetId: 'game', launchId: 'play' }), /still running/);
  release!();
  await first;
  assert.equal(pipeline.busy(), false);
});

test('a target or stage the manifest does not declare is refused by name', async (t) => {
  const pipeline = service(t, async () => 0);
  await assert.rejects(() => pipeline.startStage({ targetId: 'nope', stageId: 'matrix' }), /no target "nope"/);
  await assert.rejects(() => pipeline.startStage({ targetId: 'game', stageId: 'nope' }), /no stage "nope"/);
  await assert.rejects(() => pipeline.startLaunch({ targetId: 'game', launchId: 'nope' }), /no launch "nope"/);
});

test('with no workspace open, starting is refused and the reason points at the manifest', async (t) => {
  const pipeline = new EnginePipelineService({ workspace: () => null, spawner: async () => 0 });
  t.after(() => { void pipeline.stopAndDrain(100); });
  assert.match(pipeline.blocked() ?? '', /nib\.workspace\.nildata/);
  await assert.rejects(() => pipeline.startStage({ targetId: 'game', stageId: 'matrix' }), /No Nib workspace is open/);
});

// ------------------------------------------------------------------------ cancellation

test('cancelling marks the run cancelled and says a partial tree is left behind', async (t) => {
  let abort: AbortSignal | null = null;
  const pipeline = service(t, async (_request, output, signal) => {
    abort = signal;
    output('[ 12%] Building…\n');
    await untilAborted(signal);
    return 143;
  });
  const started = pipeline.startStage({ targetId: 'game', stageId: 'engine' });
  // Let the spawner reach its wait before cancelling.
  await new Promise((done) => { setTimeout(done, 10); });
  assert.equal(pipeline.cancel(), true);
  const [run] = await started;
  assert.equal(run.phase, 'cancelled');
  assert.equal(run.error, null, 'a cancellation is not a failure to explain');
  assert.ok(abort!.aborted);
});

test('cancelling a chain stops it rather than continuing to the next stage', async (t) => {
  const ran: string[] = [];
  let pipeline: EnginePipelineService;
  pipeline = service(t, async (request, _output, signal) => {
    const name = request.executable.split('/').pop()!;
    ran.push(name);
    if (name === 'build-engine.sh') {
      pipeline.cancel();
      await untilAborted(signal);
      return 143;
    }
    return 0;
  });
  const runs = await pipeline.startStage({ targetId: 'game', stageId: 'extension', includePrerequisites: true });
  assert.deepEqual(ran, ['build-engine.sh']);
  assert.deepEqual(runs.map((run) => run.phase), ['cancelled']);
});

test('cancelling with nothing running is a no-op rather than an error', (t) => {
  const pipeline = service(t, async () => 0);
  assert.equal(pipeline.cancel(), false);
});

// ------------------------------------------------------------------------ state

test('output is ring-buffered and says so, so a long build cannot grow without bound', async (t) => {
  const pipeline = service(t, async (_request, output) => {
    for (let index = 0; index < 2500; index += 1) output(`line ${index}\n`);
    return 0;
  });
  const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  assert.equal(run.output.length, 2000);
  assert.equal(run.outputTruncated, true);
  assert.equal(run.output[run.output.length - 1], 'line 2499', 'the newest lines are the ones kept');
});

test('output arriving in fragments is reassembled into whole lines', async (t) => {
  const pipeline = service(t, async (_request, output) => {
    output('game/matrix/a.mat');
    output('rix:1:2: broken');
    output(' thing\nnext line\n');
    output('no trailing newline');
    return 1;
  });
  const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  assert.deepEqual(run.output, ['game/matrix/a.matrix:1:2: broken thing', 'next line', 'no trailing newline']);
  // The diagnostic was only findable once the line was whole.
  assert.equal(run.diagnostics[0]?.file, 'game/matrix/a.matrix');
});

test('carriage returns from a progress line are not kept in the output', async (t) => {
  const pipeline = service(t, async (_request, output) => { output('building\r\ndone\r\n'); return 0; });
  const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  assert.deepEqual(run.output, ['building', 'done']);
});

test('state carries the active run while it runs and moves it to recent after', async (t) => {
  const seen: PipelineState[] = [];
  let release: (() => void) | null = null;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const pipeline = service(t, async () => { await gate; return 0; }, (state) => seen.push(state));
  const started = pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
  await new Promise((done) => { setTimeout(done, 10); });

  const during = pipeline.state();
  assert.equal(during.active?.label, 'Game · Matrix');
  assert.equal(during.recent.length, 0);
  assert.match(during.blocked ?? '', /still running/);

  release!();
  await started;
  const after = pipeline.state();
  assert.equal(after.active, null);
  assert.equal(after.recent.length, 1);
  assert.equal(after.blocked, null);
  assert.ok(seen.length >= 2, 'the panel was told when it started and when it finished');
});

test('only the last ten runs are kept, and one can be read back by id', async (t) => {
  const pipeline = service(t, async () => 0);
  const ids: string[] = [];
  for (let index = 0; index < 13; index += 1) {
    const [run] = await pipeline.startStage({ targetId: 'game', stageId: 'matrix' });
    ids.push(run.id);
  }
  assert.equal(pipeline.state().recent.length, 10);
  assert.ok(pipeline.run(ids[ids.length - 1]), 'the newest is held');
  assert.equal(pipeline.run(ids[0]), null, 'the oldest has been dropped');
  assert.equal(pipeline.run('run-nonexistent'), null);
});

test('draining on quit stops the child and waits for the run to settle', async (t) => {
  const pipeline = service(t, async (_request, _output, signal) => {
    await untilAborted(signal);
    return 143;
  });
  const started = pipeline.startStage({ targetId: 'game', stageId: 'engine' });
  await new Promise((done) => { setTimeout(done, 10); });
  await pipeline.stopAndDrain(2000);
  assert.equal(pipeline.busy(), false);
  const [run] = await started;
  assert.equal(run.phase, 'cancelled');
});

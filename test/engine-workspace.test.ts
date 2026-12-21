import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  WORKSPACE_MANIFEST, parseEngineWorkspace, stageOrder,
} from '../src/api/engineWorkspace';
import {
  checkVersionGate, loadEngineWorkspace, newestUnder, resolveLaunchCommand, resolveStageCommand, stageFreshness,
  targetState,
} from '../src/main/engineWorkspace';

/**
 * The manifest is a file in a repository that declares commands Antimatter will run, so the
 * validation is the security boundary and the staleness is the feature. Both are tested here.
 */

const manifest = (body: string) => `nildata 1\nobject\n  schema is "nib.workspace.v1"\n${body}\nend object\n`;

const minimal = (extra = '') => manifest(`  targets is an array
    item is an object
      id is "game"
      name is "Game"
      directory is "game"
      stages is an array
        item is an object
          id is "matrix"
          command is an array
            item is "devel/build.sh"
          end array
          produces is an array
            item is "game/bin/game.nil"
          end array
          watches is an array
            item is "game/matrix"
          end array
        end object
      end array
${extra}
    end object
  end array`);

function workspace(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-nib-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path: string, body = 'x') => {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, body);
    return full;
  };
  const age = (path: string, secondsAgo: number) => {
    const when = new Date(Date.now() - secondsAgo * 1000);
    utimesSync(join(root, path), when, when);
  };
  return { root, write, age };
}

// ------------------------------------------------------------------------- the contract

test('a manifest declaring another schema is refused by name', () => {
  assert.throws(
    () => parseEngineWorkspace('nildata 1\nobject\n  schema is "nil.project.v1"\nend object\n', '/w', '/w/m'),
    /declares schema "nil.project.v1"; Antimatter reads nib.workspace.v1/,
  );
});

test('a workspace must declare a target, and ids are unique', () => {
  assert.throws(() => parseEngineWorkspace(manifest('  targets is an array\n  end array'), '/w', '/w/m'), /at least one target/);
  const twice = manifest(`  targets is an array
    item is an object
      id is "game"
      directory is "a"
    end object
    item is an object
      id is "game"
      directory is "b"
    end object
  end array`);
  assert.throws(() => parseEngineWorkspace(twice, '/w', '/w/m'), /declared twice/);
});

test('a command is an argument array and its program must be a workspace path', () => {
  const bad = (command: string) => manifest(`  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "s"
          command is an array
${command}
          end array
        end object
      end array
    end object
  end array`);
  // A shell string is not a command here; the first element is the program and nothing splits it.
  assert.throws(() => parseEngineWorkspace(bad('            item is "/bin/sh"'), '/w', '/w/m'), /must be relative to the workspace/);
  assert.throws(() => parseEngineWorkspace(bad('            item is "../escape.sh"'), '/w', '/w/m'), /must stay inside the workspace/);
  assert.throws(() => parseEngineWorkspace(bad(''), '/w', '/w/m'), /must name a program/);
  // Arguments are not paths and are passed through as written, including ones that look like flags.
  const fine = parseEngineWorkspace(bad('            item is "devel/x.sh"\n            item is "--jobs=8"'), '/w', '/w/m');
  assert.deepEqual(fine.targets[0].stages[0].command, ['devel/x.sh', '--jobs=8']);
});

test('a stage may not require something no stage declares, nor form a cycle', () => {
  const requiring = (requires: string) => manifest(`  shared is an array
    item is an object
      id is "engine"
      command is an array
        item is "devel/engine.sh"
      end array
    end object
  end array
  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "matrix"
          command is an array
            item is "devel/matrix.sh"
          end array
          requires is an array
${requires}
          end array
        end object
      end array
    end object
  end array`);
  assert.throws(() => parseEngineWorkspace(requiring('            item is "nothing"'), '/w', '/w/m'), /requires "nothing", which no stage declares/);
  // A target stage requiring a shared one is the normal case and must be allowed.
  const ok = parseEngineWorkspace(requiring('            item is "engine"'), '/w', '/w/m');
  assert.deepEqual(ok.targets[0].stages[0].requires, ['engine']);
  // Self-reference is the cheapest cycle to write by accident.
  assert.throws(() => parseEngineWorkspace(requiring('            item is "matrix"'), '/w', '/w/m'), /stage cycle/);
});

test('an option is a bounded integer, because it becomes an environment value', () => {
  const option = (body: string) => manifest(`  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "s"
          command is an array
            item is "devel/x.sh"
          end array
          options is an array
            item is an object
${body}
            end object
          end array
        end object
      end array
    end object
  end array`);
  assert.throws(() => parseEngineWorkspace(option('              name is "jobs"'), '/w', '/w/m'), /environment variable name such as JOBS/);
  assert.throws(
    () => parseEngineWorkspace(option('              name is "JOBS"\n              minimum is 4\n              maximum is 2'), '/w', '/w/m'),
    /impossible range/,
  );
  assert.throws(
    () => parseEngineWorkspace(option('              name is "JOBS"\n              minimum is 1\n              maximum is 8\n              value is 99'), '/w', '/w/m'),
    /outside its own range/,
  );
});

test('a diagnostic pattern must compile, and may not reference a group it has not got', () => {
  const diagnostic = (body: string) => `${minimal().trimEnd().slice(0, -'end object'.length)}  diagnostics is an array
    item is an object
      id is "d"
${body}
    end object
  end array
end object
`;
  assert.throws(() => parseEngineWorkspace(diagnostic('      pattern is "([unclosed"'), '/w', '/w/m'), /not a valid regular expression/);
  assert.throws(
    () => parseEngineWorkspace(diagnostic('      pattern is "^(a):(b)$"\n      file is 5'), '/w', '/w/m'),
    /refers to capture group 5, and the pattern has 2/,
  );
  const ok = parseEngineWorkspace(diagnostic('      pattern is "^(a):(\\\\d+)$"\n      file is 1\n      line is 2'), '/w', '/w/m');
  assert.deepEqual(
    { file: ok.diagnostics[0].file, line: ok.diagnostics[0].line, severity: ok.diagnostics[0].severity },
    { file: 1, line: 2, severity: 'error' },
  );
});

test('a pattern may declare the root its captured paths are relative to', () => {
  const diagnostic = (body: string) => `${minimal().trimEnd().slice(0, -'end object'.length)}  diagnostics is an array
    item is an object
      id is "d"
${body}
    end object
  end array
end object
`;
  const ok = parseEngineWorkspace(diagnostic('      pattern is "at \\\\((\\\\S+):(\\\\d+)\\\\)"\n      file is 1\n      line is 2\n      base is "engine"'), '/w', '/w/m');
  assert.equal(ok.diagnostics[0].base, 'engine');
  // A base that prefixes nothing is a mistake worth naming rather than ignoring.
  assert.throws(
    () => parseEngineWorkspace(diagnostic('      pattern is "^ERROR: (.+)$"\n      message is 1\n      base is "engine"'), '/w', '/w/m'),
    /has nothing to prefix/,
  );
  assert.throws(
    () => parseEngineWorkspace(diagnostic('      pattern is "(a):(1)"\n      file is 1\n      base is "../outside"'), '/w', '/w/m'),
    /must stay inside the workspace/,
  );
});

test('stage order resolves prerequisites depth first, each one once', () => {
  const chained = manifest(`  shared is an array
    item is an object
      id is "engine"
      command is an array
        item is "devel/engine.sh"
      end array
    end object
  end array
  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "matrix"
          command is an array
            item is "devel/matrix.sh"
          end array
          requires is an array
            item is "engine"
          end array
        end object
        item is an object
          id is "extension"
          command is an array
            item is "devel/extension.sh"
          end array
          requires is an array
            item is "engine"
            item is "matrix"
          end array
        end object
      end array
    end object
  end array`);
  const ws = parseEngineWorkspace(chained, '/w', '/w/m');
  assert.deepEqual(
    stageOrder(ws, ws.targets[0], 'extension').map((stage) => stage.id),
    ['engine', 'matrix', 'extension'],
    'the engine appears once even though two stages require it',
  );
  assert.deepEqual(stageOrder(ws, ws.targets[0], 'matrix').map((stage) => stage.id), ['engine', 'matrix']);
});

// ------------------------------------------------------------------------- discovery

test('a workspace with no manifest is reported as absent, not as an error', (t) => {
  const { root } = workspace(t);
  const load = loadEngineWorkspace(root);
  assert.equal(load.workspace, null);
  assert.equal(load.error, null, 'absence is a normal state and must not read as a failure');
  assert.match(load.searched, /nib\.workspace\.nildata$/);
  assert.equal(load.levelsUp, 0);
});

test('the manifest is found from a directory inside the project', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  mkdirSync(join(root, 'game', 'matrix', 'world'), { recursive: true });

  // Opening the game, not the checkout, is how most of this work actually starts.
  const fromGame = loadEngineWorkspace(join(root, 'game'));
  assert.ok(fromGame.workspace);
  assert.equal(fromGame.workspace.root, root, 'paths resolve against the manifest, not the open folder');
  assert.equal(fromGame.levelsUp, 1);
  assert.equal(fromGame.openedAt, join(root, 'game'));

  const fromDeeper = loadEngineWorkspace(join(root, 'game', 'matrix', 'world'));
  assert.ok(fromDeeper.workspace);
  assert.equal(fromDeeper.levelsUp, 3);
  assert.equal(fromDeeper.workspace.root, root);
});

test('opening a folder inside a target suggests that target', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, manifest(`  targets is an array
    item is an object
      id is "game"
      directory is "game"
    end object
    item is an object
      id is "other"
      directory is "other"
    end object
    item is an object
      id is "nested"
      directory is "game/nested"
    end object
  end array`));
  mkdirSync(join(root, 'game', 'nested', 'matrix'), { recursive: true });
  mkdirSync(join(root, 'other'), { recursive: true });

  assert.equal(loadEngineWorkspace(join(root, 'other')).suggestedTargetId, 'other');
  assert.equal(loadEngineWorkspace(join(root, 'game')).suggestedTargetId, 'game');
  // The deepest match wins, so a target inside another is preferred over its parent.
  assert.equal(loadEngineWorkspace(join(root, 'game', 'nested', 'matrix')).suggestedTargetId, 'nested');
  // The checkout root is in no target, and nothing is suggested rather than something guessed.
  assert.equal(loadEngineWorkspace(root).suggestedTargetId, null);
});

test('the nearest manifest wins, even when it is the broken one', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  mkdirSync(join(root, 'game'), { recursive: true });
  write(join('game', WORKSPACE_MANIFEST), 'nildata 1\nobject\n  schema is "nib.workspace.v1"\n  targets is wrong\nend object\n');

  // Quietly preferring the grandparent's working manifest would hide the broken one beside you.
  const load = loadEngineWorkspace(join(root, 'game'));
  assert.equal(load.workspace, null);
  assert.match(load.error ?? '', /line 4/);
  assert.equal(load.levelsUp, 0);
});

test('the climb stops at the filesystem root rather than reading from it', (t) => {
  const { root } = workspace(t);
  const load = loadEngineWorkspace(root);
  assert.equal(load.workspace, null);
  // Nothing above a temporary directory holds a manifest, and the search ended without one.
  assert.equal(load.error, null);
});

test('a manifest sitting in the home directory is not inherited', (t) => {
  // The suite redirects HOME to a sandbox, so this writes where a real one would be a mistake.
  const home = homedir();
  const manifestPath = join(home, WORKSPACE_MANIFEST);
  writeFileSync(manifestPath, minimal());
  t.after(() => rmSync(manifestPath, { force: true }));
  const project = join(home, 'some-project');
  mkdirSync(project, { recursive: true });
  t.after(() => rmSync(project, { recursive: true, force: true }));

  const load = loadEngineWorkspace(project);
  assert.equal(load.workspace, null, 'a project under home must not pick up a manifest from home itself');
  assert.equal(loadEngineWorkspace(home).workspace, null, 'nor does opening home read it');
});

test('the climb is bounded, so a deep path does not read from far away', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  const deep = join(root, ...Array.from({ length: 20 }, (_, index) => `level${index}`));
  mkdirSync(deep, { recursive: true });
  const load = loadEngineWorkspace(deep);
  assert.equal(load.workspace, null, 'twenty levels is past the limit, so the manifest is not inherited');
  assert.equal(load.openedAt, deep);
});

test('a manifest that is a symbolic link is not read', (t) => {
  const { root, write } = workspace(t);
  const real = write('elsewhere.nildata', minimal());
  symlinkSync(real, join(root, WORKSPACE_MANIFEST));
  const load = loadEngineWorkspace(root);
  assert.equal(load.workspace, null);
  assert.match(load.error ?? '', /symbolic link/);
});

test('a malformed manifest reports the line rather than going quiet', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, 'nildata 1\nobject\n  schema is "nib.workspace.v1"\n  targets is wrong\nend object\n');
  const load = loadEngineWorkspace(root);
  assert.equal(load.workspace, null);
  assert.match(load.error ?? '', /line 4/);
});

test('no open workspace is not an error either', () => {
  assert.deepEqual(loadEngineWorkspace(null), {
    workspace: null, error: null, searched: '', openedAt: '', levelsUp: 0, suggestedTargetId: null,
  });
});

// ------------------------------------------------------------------------- staleness

test('a stage with no artifact yet is "never built", and names what is missing', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  write('game/matrix/main.matrix');
  const ws = loadEngineWorkspace(root).workspace!;
  const state = stageFreshness(root, ws.targets[0].stages[0]);
  assert.equal(state.freshness, 'missing');
  assert.match(state.reason, /game\/bin\/game\.nil does not exist/);
  assert.equal(state.builtAt, null);
});

test('an artifact newer than every source is up to date', (t) => {
  const { root, write, age } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  write('game/matrix/main.matrix');
  write('game/bin/game.nil');
  age('game/matrix/main.matrix', 60);
  const ws = loadEngineWorkspace(root).workspace!;
  const state = stageFreshness(root, ws.targets[0].stages[0]);
  assert.equal(state.freshness, 'fresh');
  assert.ok(state.builtAt);
});

test('a source newer than the artifact is out of date, and the source is named', (t) => {
  const { root, write, age } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  write('game/bin/game.nil');
  write('game/matrix/main.matrix');
  write('game/matrix/world.matrix');
  age('game/bin/game.nil', 60);
  age('game/matrix/main.matrix', 120);
  const ws = loadEngineWorkspace(root).workspace!;
  const state = stageFreshness(root, ws.targets[0].stages[0]);
  assert.equal(state.freshness, 'stale');
  // The newest source decides, not the first one found.
  assert.match(state.reason, /world\.matrix is newer than game\/bin\/game\.nil/);
});

test('the oldest artifact decides, so one stale output rebuilds the stage', (t) => {
  const { root, write, age } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal().replace(
    '            item is "game/bin/game.nil"',
    '            item is "game/bin/game.nil"\n            item is "game/bin/lib.so"',
  ));
  write('game/bin/game.nil');
  write('game/bin/lib.so');
  write('game/matrix/main.matrix');
  age('game/bin/lib.so', 300);
  age('game/matrix/main.matrix', 120);
  const ws = loadEngineWorkspace(root).workspace!;
  const state = stageFreshness(root, ws.targets[0].stages[0]);
  assert.equal(state.freshness, 'stale');
  assert.match(state.reason, /newer than game\/bin\/lib\.so/);
});

test('an object file beside a source is build output, not a source', (t) => {
  const { root, write, age } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  write('game/matrix/main.matrix');
  write('game/bin/game.nil');
  age('game/matrix/main.matrix', 300);
  // Compiling wrote this, after the artifact. Counting it would make the stage permanently stale.
  write('game/matrix/main.o');
  const ws = loadEngineWorkspace(root).workspace!;
  assert.equal(stageFreshness(root, ws.targets[0].stages[0]).freshness, 'fresh');
});

test('a stage with nothing declared to judge by says so rather than guessing', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, manifest(`  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "s"
          command is an array
            item is "devel/x.sh"
          end array
        end object
      end array
    end object
  end array`));
  const ws = loadEngineWorkspace(root).workspace!;
  const state = stageFreshness(root, ws.targets[0].stages[0]);
  assert.equal(state.freshness, 'unknown');
  assert.match(state.reason, /declares no artifacts/);
});

test('the walk does not follow a symlink out of the workspace', (t) => {
  const { root, write } = workspace(t);
  const outside = mkdtempSync(join(tmpdir(), 'antimatter-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'newer.matrix'), 'x');
  write('game/matrix/main.matrix');
  symlinkSync(join(outside, 'newer.matrix'), join(root, 'game/matrix/link.matrix'));
  const newest = newestUnder(root, ['game/matrix'], new Set());
  assert.ok(newest);
  assert.match(newest.path, /main\.matrix$/, 'the link was skipped, so the real file is the newest');
});

test('a stale prerequisite blocks the stage that needs it', (t) => {
  const { root, write, age } = workspace(t);
  write(WORKSPACE_MANIFEST, manifest(`  shared is an array
    item is an object
      id is "engine"
      command is an array
        item is "devel/engine.sh"
      end array
      produces is an array
        item is "engine/bin/engine"
      end array
      watches is an array
        item is "engine/core"
      end array
    end object
  end array
  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "matrix"
          command is an array
            item is "devel/matrix.sh"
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
        end object
      end array
    end object
  end array`));
  write('engine/bin/engine');
  write('engine/core/main.cpp');
  write('game/bin/game.nil');
  write('game/matrix/main.matrix');
  age('engine/bin/engine', 300);
  age('game/matrix/main.matrix', 120);

  const ws = loadEngineWorkspace(root).workspace!;
  const state = targetState(ws, ws.targets[0]);
  const engine = state.stages.find((stage) => stage.stageId === 'engine')!;
  const matrix = state.stages.find((stage) => stage.stageId === 'matrix')!;
  assert.equal(engine.freshness, 'stale');
  assert.equal(matrix.freshness, 'fresh', 'its own artifact is current');
  assert.deepEqual(matrix.blockedBy, ['engine'], 'but building it now would compile against a stale engine');
});

test('an unknown prerequisite does not block, because unknown only means undeclared', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, manifest(`  shared is an array
    item is an object
      id is "engine"
      command is an array
        item is "devel/engine.sh"
      end array
    end object
  end array
  targets is an array
    item is an object
      id is "game"
      directory is "game"
      stages is an array
        item is an object
          id is "matrix"
          command is an array
            item is "devel/matrix.sh"
          end array
          requires is an array
            item is "engine"
          end array
        end object
      end array
    end object
  end array`));
  const ws = loadEngineWorkspace(root).workspace!;
  const state = targetState(ws, ws.targets[0]);
  assert.deepEqual(state.stages.find((stage) => stage.stageId === 'matrix')!.blockedBy, []);
});

test('a target reads its own version, and the gate is never run by a read', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal('      versionFile is "VERSION"'));
  write('game/VERSION', 'v44\n');
  const ws = loadEngineWorkspace(root).workspace!;
  const state = targetState(ws, ws.targets[0]);
  assert.equal(state.version.version, 'v44');
  assert.equal(state.version.gate, 'unknown');
  assert.match(state.version.detail, /no version gate/);
});

// ------------------------------------------------------------------------- execution surface

test('the version gate reports pass and fail from its exit code', async (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal('      versionFile is "VERSION"\n      versionGate is an array\n        item is "game/tools/gate.sh"\n        item is "--check"\n      end array'));
  write('game/VERSION', 'v2');
  const gate = write('game/tools/gate.sh', '#!/bin/sh\nif [ "$1" = "--check" ]; then echo "version is current"; exit 0; fi\necho "bad call" >&2; exit 3\n');
  const { chmodSync } = await import('node:fs');
  chmodSync(gate, 0o755);

  const ws = loadEngineWorkspace(root).workspace!;
  const passing = await checkVersionGate(ws, ws.targets[0]);
  assert.equal(passing.gate, 'pass');
  assert.equal(passing.version, 'v2');
  assert.match(passing.detail, /version is current/);

  write('game/tools/gate.sh', '#!/bin/sh\necho "VERSION must be advanced" >&2\nexit 1\n');
  chmodSync(gate, 0o755);
  const failing = await checkVersionGate(ws, ws.targets[0]);
  assert.equal(failing.gate, 'fail');
  assert.match(failing.detail, /must be advanced/);
});

test('a missing gate is unknown rather than a failure', async (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal('      versionGate is an array\n        item is "game/tools/absent.sh"\n      end array'));
  const ws = loadEngineWorkspace(root).workspace!;
  const state = await checkVersionGate(ws, ws.targets[0]);
  assert.equal(state.gate, 'unknown');
  assert.match(state.detail, /was not found/);
});

test('a command whose program is not in the workspace is refused before anything runs', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal());
  const ws = loadEngineWorkspace(root).workspace!;
  const resolved = resolveStageCommand(ws, ws.targets[0], 'matrix');
  assert.ok('error' in resolved);
  assert.match(resolved.error, /devel\/build\.sh was not found/);

  write('devel/build.sh');
  const found = resolveStageCommand(ws, ws.targets[0], 'matrix');
  assert.ok('executable' in found);
  assert.equal(found.cwd, root, 'no declared cwd means the workspace root');
});

test('a launch refuses extra arguments it did not say it takes', (t) => {
  const { root, write } = workspace(t);
  write(WORKSPACE_MANIFEST, minimal(`      launches is an array
        item is an object
          id is "editor"
          command is an array
            item is "devel/run.sh"
            item is "--editor"
          end array
        end object
        item is an object
          id is "play"
          command is an array
            item is "devel/run.sh"
          end array
          acceptsArguments is true
        end object
      end array`));
  write('devel/run.sh');
  const ws = loadEngineWorkspace(root).workspace!;
  const refused = resolveLaunchCommand(ws, ws.targets[0], 'editor', ['--headless']);
  assert.ok('error' in refused);
  assert.match(refused.error, /does not take extra arguments/);

  const allowed = resolveLaunchCommand(ws, ws.targets[0], 'play', ['--', '--nib-play']);
  assert.ok('args' in allowed);
  // Appended, never interpolated: the declared arguments keep their order and position.
  assert.deepEqual(allowed.args, ['--', '--nib-play']);
});

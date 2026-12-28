import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { forgetMatrixToolchain, matrixToolchain, parseDiagnostics } from '../src/main/matrix';

/**
 * The compiler's diagnostics are the part an agent acts on, so they are parsed rather than shown
 * raw: a code to branch on, a line to go to, and the `help:` line, which is usually the whole
 * answer. These tests pin the real output of nilcompiler 1.0.0-rc.1.
 */
const REAL_OUTPUT = `error[MX0104]: expected a statement, found 'while'
  --> /tmp/antimatter-matrix-x/program.matrix:4:5
  |
4 |     while index is at most 10 begin paragraph
  |     ^^^^^
  = help: a statement begins with value, variable, constant, set, say, give, evaluate, append, when, repeat or switch
error[MX0105]: expected a declaration, found 'end'
   --> /tmp/antimatter-matrix-x/program.matrix:6:1
   |
6 | end paragraph
  = help: a declaration is '<name> <clauses> begin <kind>'
`;

test('reads every diagnostic out of the compiler output', () => {
  const found = parseDiagnostics(REAL_OUTPUT);
  assert.equal(found.length, 2);
  assert.equal(found[0].code, 'MX0104');
  assert.equal(found[0].severity, 'error');
  assert.equal(found[0].message, "expected a statement, found 'while'");
  assert.equal(found[0].line, 4);
  assert.equal(found[0].column, 5);
  assert.match(found[0].help ?? '', /a statement begins with value/);
  assert.equal(found[1].code, 'MX0105');
  assert.equal(found[1].line, 6);
});

test('a diagnostic does not take the help belonging to the next one', () => {
  const found = parseDiagnostics(REAL_OUTPUT);
  assert.match(found[1].help ?? '', /a declaration is/);
  assert.notEqual(found[0].help, found[1].help);
});

test('warnings are told apart from errors', () => {
  const found = parseDiagnostics("warning[MX0200]: unused binding\n  --> a.matrix:2:3\n");
  assert.equal(found.length, 1);
  assert.equal(found[0].severity, 'warning');
  assert.equal(found[0].line, 2);
});

test('output with no diagnostics yields none, rather than a fabricated one', () => {
  assert.deepEqual(parseDiagnostics('Compiled files to ... in topological order:\n'), []);
  assert.deepEqual(parseDiagnostics(''), []);
});

test('Matrix locates a renamed SDK checkout and keeps explicit and existing SDK precedence', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'antimatter-matrix-sdk-'));
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ANTIMATTER_NIL_SDK: process.env.ANTIMATTER_NIL_SDK };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    forgetMatrixToolchain();
    rmSync(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.ANTIMATTER_NIL_SDK;

  const fresh = join(home, 'Desktop', 'exec-nilf', 'sdk');
  const existing = join(home, 'exec-nil-framework', 'sdk');
  for (const root of [fresh, existing]) {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'nilcompiler'), '', { mode: 0o755 });
    forgetMatrixToolchain();
    assert.equal((await matrixToolchain()).root, root);
  }

  process.env.ANTIMATTER_NIL_SDK = fresh;
  forgetMatrixToolchain();
  assert.equal((await matrixToolchain()).root, fresh);
});

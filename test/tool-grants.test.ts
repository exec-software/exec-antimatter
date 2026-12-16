import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyGrants, readGrants, type ToolGrantsFile } from '../mcp/grants';
import { insideWorkspace } from '../mcp/workspace';
import { childEnvironment } from '../src/main/mcp';
import { BUILTIN_SERVER_ID, decide, isTrustedTool, tierOf } from '../src/main/toolPolicy';

const SESSION = 'session-under-test';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-grants-'));
  const workspace = join(root, 'project');
  const outside = join(root, 'Downloads');
  mkdirSync(workspace);
  mkdirSync(outside);
  const grantsFile = join(root, 'tool-grants.json');
  const previous = { file: process.env.ANTIMATTER_TOOL_GRANTS, session: process.env.ANTIMATTER_TOOL_SESSION };
  process.env.ANTIMATTER_TOOL_GRANTS = grantsFile;
  process.env.ANTIMATTER_TOOL_SESSION = SESSION;
  t.after(() => {
    process.env.ANTIMATTER_TOOL_GRANTS = previous.file;
    process.env.ANTIMATTER_TOOL_SESSION = previous.session;
    rmSync(root, { recursive: true, force: true });
  });
  const write = (grants: Partial<ToolGrantsFile>) =>
    writeFileSync(grantsFile, JSON.stringify({ ...emptyGrants(SESSION), ...grants }));
  return { root, workspace: realpathSync(workspace), outside: realpathSync(outside), grantsFile, write };
}

test('with nothing granted the boundary is exactly what it was', (t) => {
  const f = fixture(t);
  assert.equal(insideWorkspace(f.workspace, 'notes.md'), join(f.workspace, 'notes.md'));
  assert.throws(() => insideWorkspace(f.workspace, join(f.outside, 'report.md')), /outside the workspace/);
  // No grant file at all is the common case and must not throw something else.
  assert.throws(() => insideWorkspace(f.workspace, '../escape.txt'), /outside the workspace/);
});

test('a refusal tells the model a grant is possible, so it asks instead of giving up', (t) => {
  const f = fixture(t);
  assert.throws(() => insideWorkspace(f.workspace, join(f.outside, 'report.md')), /request_folder_access/);
});

test('a granted folder is usable, and revoking it takes effect on the next call', (t) => {
  const f = fixture(t);
  const target = join(f.outside, 'report.md');
  f.write({ roots: [{ path: f.outside, grantedAt: Date.now() }] });
  assert.equal(insideWorkspace(f.workspace, target), target);
  // Re-read per call is the whole reason this is a file: a sub-agent already running must lose
  // the grant the moment it is revoked, not at its next spawn.
  f.write({ roots: [] });
  assert.throws(() => insideWorkspace(f.workspace, target), /outside the workspace/);
});

test('a grant does not reach past the folder that was granted', (t) => {
  const f = fixture(t);
  f.write({ roots: [{ path: f.outside, grantedAt: Date.now() }] });
  const sibling = join(f.root, 'not-granted');
  mkdirSync(sibling);
  assert.throws(() => insideWorkspace(f.workspace, join(sibling, 'x.md')), /outside the workspace/);
});

test('suspending the boundary allows any path, and only while it is set', (t) => {
  const f = fixture(t);
  const anywhere = join(f.root, 'not-granted', 'deep', 'x.md');
  f.write({ unbounded: true });
  assert.equal(insideWorkspace(f.workspace, anywhere), anywhere);
  f.write({ unbounded: false });
  assert.throws(() => insideWorkspace(f.workspace, anywhere), /outside the workspace/);
});

/**
 * The failure that makes a grant file dangerous: one left behind by a previous run. Grants are
 * meant to die with the app, and the only thing standing between "lasts the session" and "lasts
 * forever" is that a stale session id grants nothing.
 */
test('a grant file from another run grants nothing', (t) => {
  const f = fixture(t);
  writeFileSync(f.grantsFile, JSON.stringify({
    version: 1, session: 'a-previous-run', roots: [{ path: f.outside, grantedAt: Date.now() }], unbounded: true,
  }));
  assert.throws(() => insideWorkspace(f.workspace, join(f.outside, 'report.md')), /outside the workspace/);
  const grants = readGrants(SESSION);
  assert.deepEqual(grants.roots, []);
  assert.equal(grants.unbounded, false);
});

test('a grant file that cannot be understood narrows, never widens', (t) => {
  const f = fixture(t);
  const target = join(f.outside, 'report.md');
  for (const body of ['{ not json', '{"version":2,"session":"session-under-test","unbounded":true}', 'null', '[]']) {
    writeFileSync(f.grantsFile, body);
    assert.throws(() => insideWorkspace(f.workspace, target), /outside the workspace/, `body: ${body}`);
  }
});

test('no session means no grants, whatever the file says', (t) => {
  const f = fixture(t);
  f.write({ unbounded: true });
  const grants = readGrants('');
  assert.equal(grants.unbounded, false, 'a child spawned without the session variable gets the plain boundary');
});

/**
 * Granting a folder must not grant whatever links inside it point at, and a link inside the
 * project must not reach a granted folder's neighbours. The resolved anchor is what is compared.
 */
test('symlinks are resolved before a grant is applied', (t) => {
  const f = fixture(t);
  const secret = join(f.root, 'secret');
  mkdirSync(secret);
  writeFileSync(join(secret, 'key'), 'x');
  symlinkSync(secret, join(f.outside, 'link'));

  f.write({ roots: [{ path: f.outside, grantedAt: Date.now() }] });
  assert.throws(
    () => insideWorkspace(f.workspace, join(f.outside, 'link', 'key')),
    /outside the workspace/,
    'a link inside a granted folder does not extend the grant to its destination');

  // And the plain case still works through the grant.
  const plain = join(f.outside, 'report.md');
  assert.equal(insideWorkspace(f.workspace, plain), plain);
});

test('a granted folder that has since been deleted grants nothing', (t) => {
  const f = fixture(t);
  const gone = join(f.root, 'gone');
  mkdirSync(gone);
  f.write({ roots: [{ path: gone, grantedAt: Date.now() }, { path: f.outside, grantedAt: Date.now() }] });
  rmSync(gone, { recursive: true, force: true });
  // The missing one is skipped rather than throwing, so the surviving grant still works.
  const plain = join(f.outside, 'report.md');
  assert.equal(insideWorkspace(f.workspace, plain), plain);
});

test('every spawned server is told where the grants are', () => {
  const env = childEnvironment({ builtin: true, env: {} }, '/tmp/project', {}, {}, {
    ANTIMATTER_TOOL_GRANTS: '/tmp/grants.json', ANTIMATTER_TOOL_SESSION: 'abc',
  });
  assert.equal(env.ANTIMATTER_TOOL_GRANTS, '/tmp/grants.json');
  assert.equal(env.ANTIMATTER_TOOL_SESSION, 'abc');
  assert.equal(env.ANTIMATTER_WORKSPACE, '/tmp/project', 'the workspace still travels as before');
});

/**
 * The grant request is the one call whose point is to put a decision in front of the person, so
 * it must never resolve to 'allow' — including under Full access, which is full access to the
 * project and has never spoken for anything outside it.
 */
test('asking for a folder always asks, in every access mode', () => {
  for (const mode of ['read', 'ask', 'full'] as const) {
    assert.equal(decide('request_folder_access', mode), 'ask', `mode: ${mode}`);
  }
  assert.equal(
    decide('request_folder_access', { mode: 'full', machineWideWithoutAsking: true, screenCaptureWithoutAsking: true }),
    'ask',
    'standing machine-wide consent is for the command line and does not answer this');
  assert.equal(tierOf('request_folder_access'), 'danger');
  // A third-party server advertising the same name gains nothing from the bundled classification.
  assert.equal(decide('request_folder_access', { mode: 'full', serverId: 'someone-else' }), 'ask');
  assert.equal(decide('request_folder_access', { mode: 'read', serverId: 'someone-else' }), 'deny');
});

/**
 * Name-squatting. The interception that performs a grant is keyed on the bundled server as well
 * as the tool name, so a configured third-party server advertising `request_folder_access`
 * cannot reach it — approving its call runs it on that server, where it refuses, rather than
 * silently widening the boundary for everything.
 */
test('only the bundled server reaches the grant interception', () => {
  assert.equal(isTrustedTool('request_folder_access', BUILTIN_SERVER_ID), true);
  assert.equal(isTrustedTool('request_folder_access', 'someone-else'), false);
});

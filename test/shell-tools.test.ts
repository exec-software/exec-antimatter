import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cleanChildEnv } from '../mcp/child-env';
import { openerCommand } from '../mcp/tools/desktop';
import { shellTools } from '../mcp/tools/shell';

test('child environment removes Electron node-mode markers but preserves desktop state', () => {
  assert.deepEqual(
    cleanChildEnv({
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_OVERRIDE_DIST_PATH: '/wrong',
      DISPLAY: ':0',
      WAYLAND_DISPLAY: 'wayland-0',
      PATH: '/bin',
    }),
    { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', PATH: '/bin' }
  );
});

test('run_command uses Bash rather than a generic sh', async (t) => {
  if (process.platform === 'win32') return t.skip('Bash contract is specific to Unix builds.');
  const workspace = mkdtempSync(join(tmpdir(), 'antimatter-shell-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));

  const result = await shellTools[0].run(
    { command: '[[ "antimatter" == a* ]] && echo bash-ok' },
    { workspace }
  );
  assert.match(result, /\[exit\] 0/);
  assert.match(result, /bash-ok/);
});

test('desktop opener keeps paths with spaces as one argument', () => {
  assert.deepEqual(openerCommand('/tmp/a document.txt', 'linux'), {
    command: 'xdg-open',
    args: ['/tmp/a document.txt'],
  });
});

test('Windows desktop opener never reparses filename metacharacters through cmd.exe', () => {
  assert.deepEqual(openerCommand('C:\\work\\report & notes.txt', 'win32'), {
    command: 'explorer.exe',
    args: ['C:\\work\\report & notes.txt'],
  });
});

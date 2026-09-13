import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DevElectronProcess } from '../src/main/devElectronProcess';

const silentLog = {
  info() {},
  warn() {},
};

test('serializes rebuilds and leaves sibling dev processes alive', { timeout: 8_000 }, async () => {
  const sibling = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1_000)'], {
    stdio: 'ignore',
  });
  const manager = new DevElectronProcess({
    executable: process.execPath,
    argv: ['-e', 'setInterval(() => {}, 1_000)'],
    shutdownTimeoutMs: 500,
    log: silentLog,
  });

  try {
    await spawned(sibling);
    await manager.restart('initial test build');
    const firstPid = manager.pid;
    assert.ok(firstPid);

    // Rapid watcher notifications must coalesce behind the in-flight owner
    // operation rather than creating concurrent Electron children.
    await Promise.all([
      manager.restart('main test rebuild'),
      manager.restart('MCP test rebuild'),
    ]);

    const secondPid = manager.pid;
    assert.ok(secondPid);
    assert.notEqual(secondPid, firstPid);
    assert.equal(isAlive(firstPid), false);
    assert.equal(isAlive(sibling.pid), true);
    assert.equal(isAlive(secondPid), true);
  } finally {
    await manager.stop();
    sibling.kill('SIGKILL');
  }
});

test('an Electron child exit does not terminate its Vite owner', { timeout: 4_000 }, async () => {
  const manager = new DevElectronProcess({
    executable: process.execPath,
    argv: ['-e', 'process.exit(0)'],
    shutdownTimeoutMs: 200,
    log: silentLog,
  });

  await manager.restart('short-lived test build');
  await waitUntil(() => !manager.isRunning());

  // Reaching this assertion is the regression check: the plugin default binds
  // Electron's exit to process.exit(), while the project-side owner leaves Vite
  // alive and ready for the next rebuild.
  assert.equal(manager.pid, undefined);
});

test(
  'waits for and force-stops residual descendants before launching the replacement',
  { timeout: 8_000, skip: process.platform !== 'linux' },
  async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'antimatter-dev-process-'));
    const descendantPidPath = join(scratch, 'descendant.pid');
    const descendantScript = [
      "process.on('SIGTERM', () => {})",
      "require('node:fs').writeFileSync(process.env.ANTIMATTER_TEST_DESCENDANT_PID, String(process.pid))",
      'setInterval(() => {}, 1_000)',
    ].join(';');
    const ownerScript = [
      "const { spawn } = require('node:child_process')",
      `spawn(process.execPath, ['-e', ${JSON.stringify(descendantScript)}], { stdio: 'ignore' })`,
      'setInterval(() => {}, 1_000)',
    ].join(';');
    const manager = new DevElectronProcess({
      executable: process.execPath,
      argv: ['-e', ownerScript],
      env: {
        ...process.env,
        ANTIMATTER_TEST_DESCENDANT_PID: descendantPidPath,
      },
      shutdownTimeoutMs: 250,
      log: silentLog,
    });

    try {
      await manager.restart('descendant test build');
      const firstPid = manager.pid;
      assert.ok(firstPid);
      await waitUntil(() => existsSync(descendantPidPath));
      const stubbornDescendantPid = Number(readFileSync(descendantPidPath, 'utf8'));
      assert.ok(stubbornDescendantPid);

      await manager.restart('descendant test rebuild');

      assert.notEqual(manager.pid, firstPid);
      assert.equal(isAlive(firstPid), false);
      await waitUntil(() => !isAlive(stubbornDescendantPid), 2_000);
      assert.equal(isAlive(stubbornDescendantPid), false);
    } finally {
      await manager.stop();
      rmSync(scratch, { recursive: true, force: true });
    }
  }
);

function spawned(child: ChildProcess): Promise<void> {
  if (child.pid) return Promise.resolve();
  return new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
}

function isAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for child process state.');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

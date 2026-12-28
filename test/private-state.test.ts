import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as tasks from '../src/main/agents/tasks';
import * as carbon from '../src/main/carbon';
import * as conversations from '../src/main/conversations';
import { writePrivateFileAtomic } from '../src/main/privateState';

const permissions = (path: string): number => statSync(path).mode & 0o777;

test('atomic private file writes preserve byte views and order across multiple vectors', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-private-vector-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'state');
  const fragments = Array.from({ length: 2049 }, (_, index) => Uint8Array.of(255, index % 251, 255).subarray(1, 2));
  writePrivateFileAtomic(path, 'previous text');
  writePrivateFileAtomic(path, [new Uint8Array(), ...fragments, new Uint8Array()]);
  assert.deepEqual(fs.readFileSync(path), Buffer.from(fragments.map((fragment) => fragment[0])));
  assert.equal(permissions(path), 0o600);
  writePrivateFileAtomic(path, [new Uint8Array()]);
  assert.equal(statSync(path).size, 0);
  assert.deepEqual(readdirSync(root), ['state']);
});

test('atomic private vector writes continue after a short write inside a fragment', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-private-short-write-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'state');
  const write = fs.writevSync;
  const descriptors: number[] = [];
  const suppliedBytes: number[] = [];
  const mocked = t.mock.method(fs, 'writevSync', (descriptor: number, views: readonly NodeJS.ArrayBufferView[]) => {
    descriptors.push(descriptor);
    suppliedBytes.push(views.reduce((total, view) => total + view.byteLength, 0));
    if (descriptors.length === 1) {
      // The first fragment is two bytes. Accept three to split the second fragment.
      return write(descriptor, [views[0], Buffer.from(views[1].buffer, views[1].byteOffset, 1)]);
    }
    return write(descriptor, views);
  });
  syncBuiltinESMExports();
  try {
    writePrivateFileAtomic(path, [Uint8Array.of(1, 2), Uint8Array.of(3, 4, 5), Uint8Array.of(6, 7)]);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(suppliedBytes, [7, 4]);
  assert.equal(new Set(descriptors).size, 1);
  assert.deepEqual(fs.readFileSync(path), Buffer.from([1, 2, 3, 4, 5, 6, 7]));
});

test('an incomplete private vector write leaves the previous file and removes its temporary file', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-private-write-failure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'state');
  writePrivateFileAtomic(path, Uint8Array.of(1, 2));
  const write = fs.writevSync;
  let descriptor: number | undefined;
  const mocked = t.mock.method(fs, 'writevSync', (fd: number, views: readonly NodeJS.ArrayBufferView[]) => {
    if (descriptor !== undefined) return 0;
    descriptor = fd;
    return write(fd, views.slice(0, 1));
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => writePrivateFileAtomic(path, [Uint8Array.of(3), Uint8Array.of(4)]), /make progress/);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(descriptor !== undefined);
  assert.throws(() => fs.fstatSync(descriptor), { code: 'EBADF' });
  assert.deepEqual(fs.readFileSync(path), Buffer.from([1, 2]));
  assert.deepEqual(readdirSync(root), ['state']);
});

test('conversation and task stores migrate old permissions and atomically remain private', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-private-state-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  chmodSync(root, 0o755);

  const conversationPath = join(root, 'conversations.json');
  writeFileSync(
    conversationPath,
    JSON.stringify({ version: 1, threads: [], activeThreadId: null, pinned: [], drafts: {} }),
    { mode: 0o644 }
  );
  conversations.useStorePath(conversationPath);
  conversations.load();
  assert.equal(permissions(root), 0o700);
  assert.equal(permissions(conversationPath), 0o600);
  conversations.save({ activeThreadId: null });
  assert.equal(permissions(conversationPath), 0o600);

  chmodSync(root, 0o755);
  const taskPath = join(root, 'tasks.json');
  writeFileSync(taskPath, JSON.stringify({ version: 1, tasks: [] }), { mode: 0o644 });
  tasks.useConfigPath(taskPath);
  tasks.list();
  assert.equal(permissions(root), 0o700);
  assert.equal(permissions(taskPath), 0o600);
  tasks.add({ agentId: 'security-test', title: 'private', prompt: 'keep this private' });
  assert.equal(permissions(taskPath), 0o600);

  assert.deepEqual(
    readdirSync(root).filter((name) => name.endsWith('.tmp')),
    []
  );
});

test('carbon roots and existing and newly written carbon files are private', (t) => {
  const previousRoot = carbon.location();
  const root = mkdtempSync(join(tmpdir(), 'antimatter-private-carbon-'));
  t.after(() => {
    carbon.useRoot(previousRoot);
    rmSync(root, { recursive: true, force: true });
  });
  chmodSync(root, 0o755);
  const existing = join(root, 'carbon-existing.md');
  writeFileSync(existing, '# existing\n', { mode: 0o644 });

  carbon.useRoot(root);
  carbon.migratePermissions();
  assert.equal(permissions(root), 0o700);
  assert.equal(permissions(existing), 0o600);

  const record = carbon.ensure({
    threadId: `private-${Date.now()}`,
    model: 'coder',
    sourceName: 'local',
    workspace: '/tmp/project',
    accessMode: 'ask',
  });
  assert.equal(permissions(record.path), 0o600);
  assert.deepEqual(
    readdirSync(root).filter((name) => name.endsWith('.tmp')),
    []
  );
});

test('permission migration does not follow a symlinked carbon root', (t) => {
  const previousRoot = carbon.location();
  const base = mkdtempSync(join(tmpdir(), 'antimatter-private-carbon-link-'));
  const outside = join(base, 'outside');
  const linked = join(base, 'linked');
  const existing = join(outside, 'carbon-existing.md');
  t.after(() => {
    carbon.useRoot(previousRoot);
    rmSync(base, { recursive: true, force: true });
  });

  mkdirSync(outside, { mode: 0o755 });
  writeFileSync(existing, '# existing\n', { mode: 0o644 });
  chmodSync(outside, 0o755);
  chmodSync(existing, 0o644);
  symlinkSync(outside, linked, 'dir');
  carbon.useRoot(linked);
  carbon.migratePermissions();

  assert.equal(permissions(outside), 0o755);
  assert.equal(permissions(existing), 0o644);
});

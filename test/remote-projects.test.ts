import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { RemoteWorkspaceHost } from '../src/main/remote/host';
import { RemoteProjectCatalog } from '../src/main/remote/projects';

const protector = {
  available: () => true,
  seal: (value: string) => Buffer.from(value, 'utf8').toString('base64'),
  open: (value: string) => Buffer.from(value, 'base64').toString('utf8'),
};

test('remote projects expose opaque identity while roots stay host-private', () => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-remote-project-'));
  const file = join(root, 'state', 'projects.json');
  const catalog = new RemoteProjectCatalog(file, () => 10, () => 'project-id');
  const summary = catalog.ensure(root, 'Antimatter');

  assert.deepEqual(summary, { id: 'project-id', name: 'Antimatter' });
  assert.deepEqual(catalog.list(), [summary]);
  assert.equal(catalog.resolve('project-id')?.root, root);
  assert.equal('root' in summary, false);
  assert.match(readFileSync(file, 'utf8'), new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('remote projects de-duplicate canonical roots', () => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-remote-project-dedupe-'));
  let ids = 0;
  const catalog = new RemoteProjectCatalog(join(root, 'projects.json'), () => 10, () => `p${++ids}`);
  assert.equal(catalog.ensure(root).id, 'p1');
  assert.equal(catalog.ensure(join(root, '.')).id, 'p1');
  assert.equal(catalog.list().length, 1);
});

test('the currently confirmed desktop project is first in a remote bootstrap catalog', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-remote-project-current-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = join(root, 'first');
  const second = join(root, 'second');
  mkdirSync(first);
  mkdirSync(second);
  let selected = first;
  const host = new RemoteWorkspaceHost({
    userData: join(root, 'user-data'),
    appVersion: 'test',
    protector,
    callbacks: {
      currentProject: () => ({ root: selected }),
      bootstrap: () => ({}),
      thread: () => null,
      dispatch: () => undefined,
    },
  });

  const firstId = host.listProjects()[0].id;
  selected = second;
  const reordered = host.listProjects();
  assert.notEqual(reordered[0].id, firstId);
  assert.equal(reordered[1].id, firstId);
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { RemoteSettingsStore, httpsEndpoint } from '../src/main/remote/settings';

const interfaces = () => [
  { name: 'vpn0', address: '100.64.1.2', family: 'IPv4' as const, internal: false },
  { name: 'vpn0', address: 'fd00::2', family: 'IPv6' as const, internal: false },
];

test('remote host is disabled until one exact local interface is selected', () => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-remote-settings-'));
  const store = new RemoteSettingsStore(join(root, 'remote.json'), interfaces);
  assert.deepEqual(store.read(), { enabled: false, address: null, port: 43_128, keepAwake: false });
  assert.throws(() => store.write({ enabled: true }), /choose one network interface/i);
  assert.throws(() => store.write({ address: '0.0.0.0' }), /not assigned/i);

  const saved = store.write({ address: '100.64.1.2', enabled: true });
  assert.equal(saved.enabled, true);
  assert.equal(new RemoteSettingsStore(join(root, 'remote.json'), interfaces).read().address, '100.64.1.2');
});

test('remote HTTPS endpoints bracket IPv6 literals', () => {
  assert.equal(httpsEndpoint('100.64.1.2', 43128), 'https://100.64.1.2:43128');
  assert.equal(httpsEndpoint('fd00::2', 43128), 'https://[fd00::2]:43128');
});

test('a malformed setting cannot opt in to the remote listener', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-remote-settings-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'remote.json');
  const store = new RemoteSettingsStore(file, interfaces);
  const malformed = { address: '100.64.1.2', enabled: 'false' };
  writeFileSync(file, JSON.stringify({ version: 1, ...malformed }));
  assert.equal(store.read().enabled, false);
  assert.throws(() => store.write(malformed as unknown as Parameters<RemoteSettingsStore['write']>[0]), /must be true or false/i);
  assert.equal(store.read().enabled, false);
});

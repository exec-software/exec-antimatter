import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLines, relaySocketPath, startRelay } from '../src/main/lambdaRelay';
import type { Relayed } from '../src/api/lambdaRelay';

const carried = (channel: string, value: unknown): Relayed =>
  ({ channel, value, at: Date.now(), from: 's-test', origin: '' });

const settle = (ms = 120) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function scratch(): { path: string; clean(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'relay-'));
  return { path: join(dir, 'relay.sock'), clean: () => rmSync(dir, { recursive: true, force: true }) };
}

test('a message split across packets is still one message', () => {
  // The one off-by-one worth testing: a reader that treats each packet as a message loses both.
  const first = readLines('', '{"a":1}\n{"b":');
  assert.deepEqual(first.lines, ['{"a":1}']);
  assert.equal(first.rest, '{"b":');
  const second = readLines(first.rest, '2}\n');
  assert.deepEqual(second.lines, ['{"b":2}']);
  assert.equal(second.rest, '');
});

test('blank lines between messages are not messages', () => {
  const read = readLines('', '\n\n{"a":1}\n\n');
  assert.deepEqual(read.lines, ['{"a":1}']);
});

test('the socket is per user, and never on a shared path without the user in its name', () => {
  assert.equal(relaySocketPath({ XDG_RUNTIME_DIR: '/run/user/1000' }), '/run/user/1000/antimatter-lambda.sock');
  const fallback = relaySocketPath({});
  assert.match(fallback, /\d+-antimatter-lambda\.sock$/, 'the user id is in the name');
});

test('the first instance relays for the second', async () => {
  const { path, clean } = scratch();
  const heardByA: Relayed[] = [];
  const heardByB: Relayed[] = [];
  const a = startRelay({ path, deliver: (one) => heardByA.push(one), retryMs: 20 });
  await settle();
  const b = startRelay({ path, deliver: (one) => heardByB.push(one), retryMs: 20 });
  await settle();

  assert.equal(a.status().role, 'hub');
  assert.equal(b.status().role, 'client');

  b.send(carried('build', 'green'));
  await settle();
  assert.equal(heardByA.length, 1, 'the hub heard the client');
  assert.equal(heardByA[0].value, 'green');
  assert.equal(heardByB.length, 0, 'and the client did not hear its own echo');

  a.send(carried('build', 'red'));
  await settle();
  assert.equal(heardByB.length, 1, 'the client heard the hub');
  assert.equal(heardByB[0].value, 'red');

  await a.stop();
  await b.stop();
  clean();
});

test('a third instance hears both of the others', async () => {
  const { path, clean } = scratch();
  const heard: Relayed[][] = [[], [], []];
  const a = startRelay({ path, deliver: (one) => heard[0].push(one), retryMs: 20 });
  await settle();
  const b = startRelay({ path, deliver: (one) => heard[1].push(one), retryMs: 20 });
  const c = startRelay({ path, deliver: (one) => heard[2].push(one), retryMs: 20 });
  await settle(200);

  assert.equal(a.status().peers, 2, 'the hub is holding both');
  b.send(carried('note', 'from b'));
  await settle();
  assert.equal(heard[0].length, 1, 'the hub heard it');
  assert.equal(heard[2].length, 1, 'and it was relayed on to the third');
  assert.equal(heard[1].length, 0, 'but not back to the sender');

  await a.stop(); await b.stop(); await c.stop();
  clean();
});

test('a socket left behind by a crash does not wedge the relay', async () => {
  /*
    A stale socket file looks exactly like a live hub to bind and like nothing at all to connect.
    Unlinking only after a failed connect is what makes this self-healing -- unlinking first
    would evict a hub that was alive.
  */
  const { path, clean } = scratch();
  writeFileSync(path, '');
  const heard: Relayed[] = [];
  const a = startRelay({ path, deliver: (one) => heard.push(one), retryMs: 20 });
  await settle(400);
  assert.equal(a.status().role, 'hub', 'it took over rather than waiting for a hub that is gone');
  await a.stop();
  clean();
});

test('when the hub quits another instance takes over', async () => {
  const { path, clean } = scratch();
  const heardByB: Relayed[] = [];
  const heardByC: Relayed[] = [];
  const a = startRelay({ path, deliver: () => {}, retryMs: 20 });
  await settle();
  const b = startRelay({ path, deliver: (one) => heardByB.push(one), retryMs: 20 });
  const c = startRelay({ path, deliver: (one) => heardByC.push(one), retryMs: 20 });
  await settle(200);
  assert.equal(a.status().role, 'hub');

  await a.stop();
  await settle(500);

  const roles = [b.status().role, c.status().role].sort();
  assert.deepEqual(roles, ['client', 'hub'], 'exactly one of them took over');

  b.send(carried('after', 'still working'));
  await settle(200);
  assert.equal(heardByC.length, 1, 'and the two of them can still talk');
  assert.equal(heardByC[0].value, 'still working');

  await b.stop(); await c.stop();
  clean();
});

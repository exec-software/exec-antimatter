import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task } from '../src/main/agents/types';
import type { VitalsSnapshot } from '../src/main/vitals/types';
import { clockImpulses, taskImpulses, vitalsImpulses } from '../src/main/impulse/sources';

const snapshot = (over: Partial<VitalsSnapshot> = {}): VitalsSnapshot => ({
  at: 1_000,
  platform: 'linux',
  host: { name: 'beholder', release: '6.17.0', uptimeSeconds: 10_000 },
  cpu: { model: 'Ryzen AI Max+ 395', cores: 16, usage: 0.2, perCore: [], load: [1, 1, 1], speedMhz: 3000 },
  memory: { total: 32_000_000_000, used: 16_000_000_000, available: 16_000_000_000, swapTotal: 0, swapUsed: 0 },
  temperatures: [],
  mounts: [],
  diskIo: null,
  network: [],
  gpus: [],
  processes: [],
  app: [],
  unavailable: [],
  ...over,
});

const task = (over: Partial<Task> = {}): Task => ({
  id: 'task-1',
  agentId: 'maintainer',
  title: 'Nightly build',
  prompt: 'build it',
  source: 'schedule',
  reply: null,
  parent: null,
  state: 'done',
  workspace: null,
  createdAt: 0,
  startedAt: 0,
  finishedAt: 0,
  carbonId: null,
  schedule: null,
  paused: false,
  dueAt: null,
  error: null,
  summary: null,
  ...over,
});

test('a cool, roomy machine says nothing at all', () => {
  assert.deepEqual(vitalsImpulses(snapshot()), []);
  assert.deepEqual(
    vitalsImpulses(
      snapshot({
        temperatures: [{ label: 'edge', source: 'gpu', celsius: 62, critical: 110 }],
        mounts: [{ mount: '/', device: '/dev/nvme0n1p2', total: 1_000, used: 400 }],
      })
    ),
    []
  );
});

test('a thermal reading is scored against the sensor’s own critical point', () => {
  const [warm] = vitalsImpulses(
    snapshot({ temperatures: [{ label: 'edge', source: 'gpu', celsius: 82, critical: 110 }] })
  );
  const [nearly] = vitalsImpulses(
    snapshot({ temperatures: [{ label: 'edge', source: 'gpu', celsius: 108, critical: 110 }] })
  );

  assert.equal(warm.key, 'vitals.gpu.hot');
  assert.match(warm.summary, /edge is at 82°C/);
  assert.equal(warm.detail?.critical, 110);
  assert.ok(nearly.weight > warm.weight + 0.4, 'the same key, much louder');
  assert.ok(nearly.weight <= 1);

  // A part with a low critical point is in trouble at a temperature another part shrugs at, and
  // only the driver knows which this is.
  const [tight] = vitalsImpulses(
    snapshot({ temperatures: [{ label: 'hotspot', source: 'gpu', celsius: 86, critical: 90 }] })
  );
  assert.ok(tight.weight > warm.weight);
});

test('cpu and gpu have their own warm points, and other sensors are ignored', () => {
  const impulses = vitalsImpulses(
    snapshot({
      temperatures: [
        { label: 'cpu', source: 'cpu', celsius: 85, critical: 100 },
        { label: 'nvme', source: 'drive', celsius: 70, critical: 85 },
        { label: 'wifi', source: 'wireless', celsius: 95, critical: null },
      ],
    })
  );
  // 85 is under the CPU's 90 and the drive and radio are not the loop's business.
  assert.deepEqual(impulses, []);
});

test('memory and disk pressure are reported with the numbers that caused them', () => {
  const [memory] = vitalsImpulses(
    snapshot({ memory: { total: 100, used: 95, available: 5, swapTotal: 0, swapUsed: 0 } })
  );
  assert.equal(memory.key, 'vitals.memory.pressure');
  assert.match(memory.summary, /95% used/);

  const disks = vitalsImpulses(
    snapshot({
      mounts: [
        { mount: '/', device: 'a', total: 100, used: 95 },
        { mount: '/home/execute', device: 'b', total: 100, used: 99 },
        { mount: '/boot', device: 'c', total: 100, used: 50 },
      ],
    })
  );
  // One key per filesystem, with the slashes flattened and the root given a name of its own.
  assert.deepEqual(disks.map((impulse) => impulse.key), ['vitals.disk.root', 'vitals.disk.home-execute']);
  assert.ok(disks[1].weight > disks[0].weight);
  assert.equal(disks[1].detail?.mount, '/home/execute');
});

test('a zero-sized mount is skipped rather than divided by', () => {
  assert.deepEqual(vitalsImpulses(snapshot({ mounts: [{ mount: '/snap', device: 'x', total: 0, used: 0 }] })), []);
});

test('a recent failure is news and an old one is not', () => {
  const now = 10_000_000;
  const fresh = taskImpulses([task({ state: 'failed', finishedAt: now - 60_000, error: 'exit 1' })], now);
  assert.equal(fresh[0].key, 'task.failed.task-1');
  assert.match(fresh[0].summary, /"Nightly build" failed: exit 1/);
  assert.equal(fresh[0].detail?.agentId, 'maintainer');

  const stale = taskImpulses([task({ state: 'failed', finishedAt: now - 3 * 3_600_000, error: 'exit 1' })], now);
  assert.deepEqual(stale, []);
});

test('a task stuck in the queue is an impulse, and a succeeding one never is', () => {
  const now = 10_000_000;
  assert.deepEqual(taskImpulses([task({ state: 'done', finishedAt: now - 1_000 })], now), [], 'nothing wakes up to admire finished work');
  assert.deepEqual(taskImpulses([task({ state: 'running' })], now), []);
  assert.deepEqual(taskImpulses([task({ state: 'queued', createdAt: now - 60_000 })], now), [], 'waiting is not stuck');

  const [stuck] = taskImpulses([task({ state: 'queued', createdAt: now - 45 * 60_000 })], now);
  assert.equal(stuck.key, 'task.stale.task-1');
  assert.match(stuck.summary, /queued for 45 minutes/);

  // A paused or repeating task is not stuck; it is doing what it was told.
  assert.deepEqual(taskImpulses([task({ state: 'queued', createdAt: 0, paused: true })], now), []);
  assert.deepEqual(taskImpulses([task({ state: 'queued', createdAt: 0, schedule: 'every 60m' })], now), []);
});

test('silence arrives in coarse bands, each with its own key', () => {
  const now = 10_000_000_000;
  assert.deepEqual(clockImpulses(now, null), [], 'someone who has never spoken is not silent');
  assert.deepEqual(clockImpulses(now, now - 30 * 60_000), [], 'half an hour is not silence');

  const [hours] = clockImpulses(now, now - 3 * 3_600_000);
  assert.equal(hours.key, 'clock.silence.hours');
  assert.equal(hours.detail?.minutesSinceContact, 180);

  const [day] = clockImpulses(now, now - 20 * 3_600_000);
  assert.equal(day.key, 'clock.silence.day');

  const [days] = clockImpulses(now, now - 3 * 24 * 3_600_000);
  assert.equal(days.key, 'clock.silence.days');
  assert.ok(days.weight > hours.weight);

  // One band at a time: with a single key, settling the two-hour mark would also silence the
  // fact that it has since been a day.
  assert.equal(clockImpulses(now, now - 3 * 24 * 3_600_000).length, 1);
});

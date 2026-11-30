import type { Task } from '../agents/types';
import type { VitalsSnapshot } from '../vitals/types';
import type { ImpulseInput } from './bus';

/**
 * The producers: where impulses actually come from.
 *
 * Pure functions over snapshots something else already took. That is the whole design rule, and
 * it has two halves. The first is cost: `src/main/vitals` samples procfs once a second for a panel
 * that may not even be open, the task queue is a file that is already in memory, and the clock is
 * free — so a heartbeat that reads these costs nothing measurable, which is what makes a loop
 * running all day affordable on a machine whose GPU is also its inference device.
 *
 * The second half is the one that decides whether the feature works at all. A model asked to
 * invent its own motivations will invent them, and invented drives have no gradient: nothing in
 * the world contradicts them, so there is nothing to make the loop change its mind. These numbers
 * move whether or not anyone is thinking about them. A GPU cools. A queue drains. The person comes
 * back. That exogenous movement is the only thing standing between an impulse loop and a model
 * that has one thought forever.
 *
 * Thresholds here are starting points chosen from the shape of the signal, not measurements, and
 * every one of them is a question the journal will eventually answer: too low and the loop is
 * woken by weather, too high and it sleeps through a problem.
 */

/** Above this a thermal reading is worth noticing; at the sensor's own critical point it is loud. */
const GPU_WARM_C = 80;
const CPU_WARM_C = 90;
/** Fraction of memory in use before pressure is worth a look. */
const MEMORY_PRESSURE = 0.9;
/** Fraction of a filesystem in use before it is worth a look. A full disk ends runs. */
const DISK_FULL = 0.92;
/** A task queued longer than this without running is stuck, not waiting. */
const STALE_QUEUE_MS = 30 * 60_000;
/** How recently a task must have failed to still be news. */
const FAILURE_WINDOW_MS = 60 * 60_000;

const scale = (value: number, low: number, high: number): number =>
  Math.min(1, Math.max(0, (value - low) / Math.max(1, high - low)));

/**
 * The machine's own state.
 *
 * Temperatures are reported against the sensor's published critical point where there is one,
 * rather than against a number chosen here: a GPU at 85°C is unremarkable on one part and nearly
 * throttling on another, and the driver is the only thing that knows which.
 */
export function vitalsImpulses(snapshot: VitalsSnapshot): ImpulseInput[] {
  const impulses: ImpulseInput[] = [];

  for (const temperature of snapshot.temperatures) {
    if (temperature.source !== 'gpu' && temperature.source !== 'cpu') continue;
    const warm = temperature.source === 'gpu' ? GPU_WARM_C : CPU_WARM_C;
    const ceiling = temperature.critical ?? warm + 20;
    if (temperature.celsius < warm) continue;
    impulses.push({
      kind: 'vitals',
      key: `vitals.${temperature.source}.hot`,
      summary: `${temperature.label} is at ${Math.round(temperature.celsius)}°C.`,
      weight: 0.4 + 0.6 * scale(temperature.celsius, warm, ceiling),
      at: snapshot.at,
      detail: { celsius: Math.round(temperature.celsius), critical: temperature.critical },
    });
  }

  const memoryUsed = snapshot.memory.total ? snapshot.memory.used / snapshot.memory.total : 0;
  if (memoryUsed >= MEMORY_PRESSURE) {
    impulses.push({
      kind: 'vitals',
      key: 'vitals.memory.pressure',
      summary: `System memory is ${Math.round(memoryUsed * 100)}% used.`,
      weight: 0.4 + 0.6 * scale(memoryUsed, MEMORY_PRESSURE, 1),
      at: snapshot.at,
      detail: { usedFraction: Number(memoryUsed.toFixed(3)) },
    });
  }

  for (const mount of snapshot.mounts) {
    if (!mount.total) continue;
    const used = mount.used / mount.total;
    if (used < DISK_FULL) continue;
    impulses.push({
      kind: 'vitals',
      // Keyed by mount point so two filling disks are two impulses, with the slashes flattened:
      // a key is a dotted identifier, and `/home/execute` is not one.
      key: `vitals.disk.${mount.mount.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root'}`,
      summary: `${mount.mount} is ${Math.round(used * 100)}% full.`,
      weight: 0.5 + 0.5 * scale(used, DISK_FULL, 1),
      at: snapshot.at,
      detail: { mount: mount.mount, usedFraction: Number(used.toFixed(3)) },
    });
  }

  return impulses;
}

/**
 * Queue news.
 *
 * Only two things here are impulses: a run that failed recently, and a run that has been queued
 * long enough that something is wrong. A run that *succeeded* is deliberately not one — a loop
 * that wakes up to admire finished work is a loop that wakes up constantly on a busy machine. The
 * exception is a task someone asked to be followed up, and that arrives as `external` from
 * whatever asked.
 */
export function taskImpulses(tasks: readonly Task[], now: number): ImpulseInput[] {
  const impulses: ImpulseInput[] = [];

  for (const task of tasks) {
    if (task.state === 'failed' && task.finishedAt && now - task.finishedAt < FAILURE_WINDOW_MS) {
      impulses.push({
        kind: 'task',
        key: `task.failed.${task.id}`,
        summary: `The task "${task.title}" failed: ${task.error ?? 'no reason recorded'}.`,
        weight: 0.75,
        at: task.finishedAt,
        detail: { taskId: task.id, agentId: task.agentId },
      });
    }
    if (task.state === 'queued' && !task.paused && !task.schedule && now - task.createdAt > STALE_QUEUE_MS) {
      impulses.push({
        kind: 'task',
        key: `task.stale.${task.id}`,
        summary: `The task "${task.title}" has been queued for ${Math.round((now - task.createdAt) / 60_000)} minutes.`,
        weight: 0.45,
        at: now,
        detail: { taskId: task.id },
      });
    }
  }

  return impulses;
}

/**
 * Silence, in bands.
 *
 * Three keys rather than one rising number, because a refractory period applies per key: with one
 * key, consuming `clock.silence` at the two-hour mark would also silence the fact that it has now
 * been a day. The bands are coarse on purpose — nothing good comes of a loop that can tell the
 * difference between ninety and a hundred minutes of being left alone.
 */
export function clockImpulses(now: number, lastContactAt: number | null): ImpulseInput[] {
  if (lastContactAt === null) return [];
  const minutes = (now - lastContactAt) / 60_000;
  const bands: { key: string; after: number; weight: number; label: string }[] = [
    { key: 'clock.silence.hours', after: 120, weight: 0.4, label: 'a couple of hours' },
    { key: 'clock.silence.day', after: 60 * 12, weight: 0.6, label: 'half a day' },
    { key: 'clock.silence.days', after: 60 * 48, weight: 0.8, label: 'a couple of days' },
  ];
  const band = [...bands].reverse().find((candidate) => minutes >= candidate.after);
  if (!band) return [];
  return [
    {
      kind: 'clock',
      key: band.key,
      summary: `Nobody has said anything for ${band.label}.`,
      weight: band.weight,
      at: now,
      detail: { minutesSinceContact: Math.round(minutes) },
    },
  ];
}

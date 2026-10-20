import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, basename } from 'node:path';
import { promisify } from 'node:util';
import { parseNativeBeholddInfo } from './beholddProtocol';

const exec = promisify(execFile);
const GiB = 1024 ** 3;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export interface HagProcess { stop(): Promise<void> }
export class HagProcessCleanupError extends Error {
  constructor(message: string, readonly process: HagProcess) { super(message); }
}
export interface HagLaunchOptions {
  binary: string; config: string; port: number; modelId: string; signal?: AbortSignal;
  /** A qualification caller may shorten the product's finite lease, never extend it. */
  runtimeSeconds?: number;
  onExit(reason: string, retired?: boolean): void;
}

/** Metadata-only eligibility. The native runtime additionally enforces physical GC 11.5.1. */
export function hagCapability(vendorRoot: string): { device: string | null; reason: string | null } {
  if (process.platform !== 'linux' || process.arch !== 'x64') return { device: null, reason: 'Experimental HAG currently requires Linux x86-64 and AMD GC 11.5.1.' };
  try {
    accessSync(join(vendorRoot, 'bin', 'beholdd'), constants.R_OK | constants.X_OK);
    accessSync('/usr/bin/systemd-run', constants.X_OK);
    accessSync('/usr/bin/systemctl', constants.X_OK);
    if (!existsSync('/sys/fs/cgroup/cgroup.controllers')) throw new Error('unified cgroups unavailable');
  } catch { return { device: null, reason: 'The packaged HAG runtime and systemd user cgroup support are required.' }; }
  try {
    const devices = readdirSync('/sys/class/drm').filter((name) => /^renderD\d+$/.test(name)).filter((name) => {
      const root = join('/sys/class/drm', name, 'device');
      return readFileSync(join(root, 'vendor'), 'utf8').trim() === '0x1002' &&
        readFileSync(join(root, 'device'), 'utf8').trim() === '0x1586';
    });
    if (devices.length !== 1) return { device: null, reason: 'HAG requires one supported AMD GC 11.5.1 device (PCI 1002:1586).' };
    const device = join('/dev/dri', devices[0]);
    accessSync(device, constants.R_OK | constants.W_OK);
    return { device, reason: null };
  } catch { return { device: null, reason: 'The supported AMD render device is unavailable or this user cannot access it.' }; }
}

export function hagSystemdArgs(options: HagLaunchOptions, unit: string): string[] {
  const runtimeSeconds = options.runtimeSeconds ?? 1800;
  if (!Number.isSafeInteger(runtimeSeconds) || runtimeSeconds < 30 || runtimeSeconds > 1800) {
    throw new Error('HAG service runtime must be a whole number from 30 through 1800 seconds.');
  }
  return ['--user', '--quiet', '--collect', '--wait', '--pipe', '--service-type=exec', `--unit=${unit}`,
    '-p', 'MemoryMax=6G', '-p', 'MemoryHigh=5632M', '-p', 'MemorySwapMax=0', '-p', 'TasksMax=64',
    '-p', 'CPUQuota=25%', '-p', 'CPUAffinity=0 1', '-p', 'NoNewPrivileges=yes', '-p', 'OOMPolicy=stop',
    '-p', 'Restart=no', '-p', `RuntimeMaxSec=${runtimeSeconds}`, '-p', 'TimeoutStopSec=5', '-p', 'KillMode=control-group',
    '/usr/bin/env', 'HAG_TRACE_SUBMISSION=0', 'HAG_SERVING_AUDIT=1', 'RAYON_NUM_THREADS=1',
    'OMP_NUM_THREADS=1', 'OPENBLAS_NUM_THREADS=1', 'TOKIO_WORKER_THREADS=1',
    options.binary, 'serve', '--config', options.config, '--host', '127.0.0.1', '--port', String(options.port)];
}

function telemetry(): { available: number; temperature: number } {
  const memory = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(readFileSync('/proc/meminfo', 'utf8'));
  const temperatures: number[] = [];
  for (const directory of readdirSync('/sys/class/hwmon')) {
    const root = join('/sys/class/hwmon', directory);
    for (const label of readdirSync(root).filter((name) => /^temp\d+_label$/.test(name))) {
      if (readFileSync(join(root, label), 'utf8').trim() !== 'Tctl') continue;
      temperatures.push(Number(readFileSync(join(root, label.replace('_label', '_input')), 'utf8')) / 1000);
    }
  }
  if (!memory || !temperatures.length || temperatures.some((value) => !Number.isFinite(value) || value <= 0 || value > 150)) {
    throw new Error('HAG could not read host memory and CPU temperature safeguards.');
  }
  return { available: Number(memory[1]) * 1024, temperature: Math.max(...temperatures) };
}

export function hagResourceFailure(sample: { available: number; temperature: number }, starting = false): string | null {
  if (!Number.isFinite(sample.available) || !Number.isFinite(sample.temperature)) return 'HAG resource telemetry is invalid.';
  if (sample.available < (starting ? 12 : 4) * GiB) return `HAG requires ${starting ? 12 : 4} GiB of available host memory.`;
  if (sample.temperature >= (starting ? 60.001 : 90)) return `HAG stopped for temperature (${sample.temperature.toFixed(1)}°C). Let the computer cool before retrying.`;
  return null;
}

export function validateHagLimits(values: Record<string, string>, processStatus: string): void {
  for (const [name, expected] of Object.entries({ 'memory.max': String(6 * GiB),
    'memory.high': String(5632 * 1024 ** 2), 'memory.swap.max': '0', 'pids.max': '64' })) {
    if (values[name]?.trim() !== expected) throw new Error(`HAG containment ${name} was not applied.`);
  }
  const cpu = values['cpu.max']?.trim().split(/\s+/).map(Number);
  if (!cpu || cpu.length !== 2 || !cpu.every((n) => Number.isFinite(n) && n > 0) || cpu[0] / cpu[1] !== 0.25) {
    throw new Error('HAG CPU quota was not applied.');
  }
  if (!/^Cpus_allowed_list:\s+0-1$/m.test(processStatus) || !/^NoNewPrivs:\s+1$/m.test(processStatus)) {
    throw new Error('HAG CPU affinity or no-new-privileges containment was not applied.');
  }
}

function cgroupFailure(path: string, pid: number): string | null {
  if (!path.startsWith('/') || path.split('/').includes('..')) throw new Error('Invalid HAG cgroup identity.');
  const root = '/sys/fs/cgroup' + path;
  const read = (file: string) => readFileSync(join(root, file), 'utf8').trim();
  validateHagLimits(Object.fromEntries(['memory.max', 'memory.high', 'memory.swap.max', 'pids.max', 'cpu.max'].map((name) => [name, read(name)])),
    readFileSync(`/proc/${pid}/status`, 'utf8'));
  if (Number(read('memory.current')) >= 5632 * 1024 ** 2 || Number(read('memory.swap.current')) !== 0) return 'HAG stopped at its early memory limit.';
  for (const file of ['memory.events', 'pids.events']) {
    if (read(file).split('\n').some((line) => Number(line.split(/\s+/)[1]) !== 0)) return 'HAG stopped after a memory or task-limit event.';
  }
  return null;
}

async function unitFacts(unit: string, allowRetired = false): Promise<Record<string, string>> {
  let stdout: string;
  try {
    ({ stdout } = await exec('/usr/bin/systemctl', ['--user', 'show', unit,
      '--property=ActiveState,SubState,MainPID,ControlGroup'], { timeout: 5000, maxBuffer: 16 * 1024, env: { ...process.env, LC_ALL: 'C' } }));
  } catch (error) {
    if (allowRetired && /could not be found|not found/.test(String((error as { stderr?: unknown }).stderr))) {
      return { ActiveState: 'inactive', MainPID: '0', ControlGroup: '' };
    }
    throw error;
  }
  return Object.fromEntries(stdout.trim().split('\n').map((line) => {
    const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)];
  }));
}

async function requireFreePort(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error(`HAG port ${port} is already in use; the existing server was left untouched.`)));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => server.close(() => resolve()));
  });
}

/** Confirm the process systemd owns is also the loopback listener before using HTTP. */
function ownsListener(pid: number, port: number, binary: string): boolean {
  try {
    if (realpathSync(`/proc/${pid}/exe`) !== realpathSync(binary)) return false;
    const sockets = new Set(readdirSync(`/proc/${pid}/fd`).flatMap((fd) => {
      try { const match = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`)); return match ? [match[1]] : []; }
      catch { return []; }
    }));
    const address = `0100007F:${port.toString(16).toUpperCase().padStart(4, '0')}`;
    return readFileSync('/proc/net/tcp', 'utf8').split('\n').slice(1).some((line) => {
      const fields = line.trim().split(/\s+/); return fields[1] === address && fields[3] === '0A' && sockets.has(fields[9]);
    });
  } catch { return false; }
}

async function boundedJson(url: string): Promise<unknown> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) });
  if (!response.ok || !response.body) throw new Error('HAG did not return a healthy runtime descriptor.');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) { const item = await reader.read(); if (item.done) break; bytes += item.value.length;
      if (bytes > 64 * 1024) throw new Error('HAG metadata exceeds its fixed limit.'); chunks.push(item.value); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** Own one dedicated, finite systemd service. There is no adoption or automatic restart. */
export async function launchHag(options: HagLaunchOptions): Promise<HagProcess> {
  let quietSince = Date.now(); const quietDeadline = Date.now() + 60_000;
  for (;;) {
    options.signal?.throwIfAborted();
    const failure = hagResourceFailure(telemetry(), true);
    if (failure) quietSince = Date.now();
    if (!failure && Date.now() - quietSince >= 10_000) break;
    if (Date.now() >= quietDeadline) throw new Error(failure ?? 'HAG needs ten seconds of cool startup headroom.');
    await sleep(1000);
  }
  await requireFreePort(options.port);
  options.signal?.throwIfAborted();
  const unit = `antimatter-hag-${process.pid}-${randomUUID()}.service`;
  const environment = { ...process.env };
  delete environment.BEHOLDD_HAG_PRIVATE_CGROUP;
  const child = spawn('/usr/bin/systemd-run', hagSystemdArgs(options, unit), { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; let exited = false; let stopping = false; let online = false;
  let monitor: ReturnType<typeof setInterval> | null = null;
  let monitoring = false; let cgroup = ''; let ownedPid = 0;
  const append = (chunk: Buffer) => { log = (log + chunk.toString('utf8')).slice(-8192); };
  child.stdout?.on('data', append); child.stderr?.on('data', append);
  const retired = new Promise<void>((resolve) => {
    child.once('error', (error) => { log += error.message; exited = true; resolve(); });
    child.once('close', (code) => {
      exited = true; if (monitor) clearInterval(monitor); resolve();
      if (online && !stopping) {
        const reason = `HAG service stopped (exit ${code ?? 'unknown'}). Re-enable HAG to retry. ${log.slice(-500)}`;
        options.onExit(reason, false);
        void stop().then(() => options.onExit(reason, true), (error) => options.onExit(`${reason} Cleanup needs attention: ${String(error)}`, false));
      }
    });
  });
  const stop = async (): Promise<void> => {
    stopping = true; if (monitor) clearInterval(monitor);
    // The launcher can still be registering its unit when startup is cancelled.
    const registrationDeadline = Date.now() + 5000;
    while (!exited && Date.now() < registrationDeadline) {
      const facts = await unitFacts(unit, true);
      if (facts.ControlGroup || Number(facts.MainPID) > 0 || facts.ActiveState === 'activating') break;
      await sleep(100);
    }
    await exec('/usr/bin/systemctl', ['--user', 'stop', unit], { timeout: 12_000, maxBuffer: 16 * 1024 }).catch((error) => {
      if (!/not loaded|not found|could not be found/.test(String((error as { stderr?: unknown }).stderr))) throw error;
      if (!exited) child.kill('SIGTERM');
    });
    await Promise.race([retired, sleep(7000)]);
    const facts = await unitFacts(unit, exited);
    if (facts.ActiveState === 'active' || Number(facts.MainPID) > 0) throw new Error('The owned HAG service has not retired; another engine was not started.');
    if (!exited) throw new Error('HAG supervisor retirement could not be confirmed.');
    if (cgroup && existsSync('/sys/fs/cgroup' + cgroup) &&
      !/^populated 0$/m.test(readFileSync('/sys/fs/cgroup' + cgroup + '/cgroup.events', 'utf8'))) {
      throw new Error('The owned HAG cgroup still contains processes.');
    }
  };
  try {
    const deadline = Date.now() + 25_000;
    for (;;) {
      options.signal?.throwIfAborted();
      if (exited) throw new Error(`The contained HAG service failed to start. ${log.slice(-1000)}`);
      const facts = await unitFacts(unit, true);
      ownedPid = Number(facts.MainPID); cgroup = facts.ControlGroup;
      if (ownedPid > 0 && cgroup && basename(cgroup) === unit && ownsListener(ownedPid, options.port, options.binary)) {
        const info = parseNativeBeholddInfo(await boundedJson(`http://127.0.0.1:${options.port}/v1/beholdd/info`));
        const listed = await boundedJson(`http://127.0.0.1:${options.port}/v1/models`) as { data?: Array<{ id?: string; execution_limits?: { max_evaluated_tokens?: number } }> };
        if (!info?.execution_backends.includes('hag') || !info.operations.unload || listed.data?.length !== 1 ||
            listed.data[0].id !== options.modelId || listed.data[0].execution_limits?.max_evaluated_tokens !== 16_384) {
          throw new Error('The owned HAG runtime did not report the required model, native backend, and 16,384-position limit.');
        }
        const failure = cgroupFailure(cgroup, ownedPid) ?? hagResourceFailure(telemetry());
        if (failure) throw new Error(failure);
        break;
      }
      if (Date.now() > deadline) throw new Error('The owned HAG listener did not become ready in time.');
      await sleep(200);
    }
    online = true;
    monitor = setInterval(() => {
      if (monitoring || stopping || exited) return; monitoring = true;
      void (async () => {
        const facts = await unitFacts(unit);
        if (Number(facts.MainPID) !== ownedPid || facts.ControlGroup !== cgroup || facts.ActiveState !== 'active') throw new Error('The owned HAG service identity changed.');
        const failure = hagResourceFailure(telemetry()) ?? cgroupFailure(cgroup, ownedPid);
        if (failure) throw new Error(failure);
      })().catch(async (error) => {
        const reason = error instanceof Error ? error.message : String(error);
        options.onExit(reason, false);
        try { await stop(); options.onExit(reason); }
        catch (failure) { options.onExit(`${reason} Cleanup needs attention: ${String(failure)}`, false); }
      }).finally(() => { monitoring = false; });
    }, 2000);
    monitor.unref();
    return { stop };
  } catch (error) {
    await stop().catch((cleanup) => { throw new HagProcessCleanupError(`${String(error)}; HAG cleanup failed: ${String(cleanup)}`, { stop }); });
    throw error;
  }
}

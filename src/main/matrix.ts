/**
 * Compiling and running Matrix, on behalf of the surface.
 *
 * In the main process because it spawns a compiler and then an executable, neither of which the
 * renderer may do. See `src/api/matrix.ts` for why this exists at all.
 *
 * Everything happens in a directory of its own under the app's temporary space, removed
 * afterwards whatever the outcome. The compiler bundles a program into a single self-contained
 * executable, so there is nothing to clean up beyond that directory and nothing left behind that
 * could be run later by accident.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  MATRIX_MAX_OUTPUT, MATRIX_MAX_SOURCE, MATRIX_TIMEOUT_MS,
  type MatrixDiagnostic, type MatrixRun, type MatrixToolchain,
} from '../api/matrix';
import { NIL_FRAMEWORK_CHECKOUT_NAMES } from './environment/ny';

/**
 * Where to look for the SDK.
 *
 * An environment variable first, so a different build can be pointed at without a code change,
 * then the places it is normally checked out. Deliberately not bundled: the toolchain is its own
 * project with its own release cadence, and a copy vendored in here would be stale by the time
 * anybody noticed.
 */
function sdkRoots(): string[] {
  const configured = process.env.ANTIMATTER_NIL_SDK;
  const home = homedir();
  return [
    ...(configured ? [configured] : []),
    ...NIL_FRAMEWORK_CHECKOUT_NAMES.flatMap(name => [join(home, 'Desktop', name, 'sdk'), join(home, name, 'sdk')]),
  ];
}

let cached: MatrixToolchain | null = null;

export async function matrixToolchain(): Promise<MatrixToolchain> {
  if (cached) return cached;
  for (const root of sdkRoots()) {
    if (!existsSync(join(root, 'nilcompiler'))) continue;
    const version = await capture(join(root, 'nilcompiler'), ['--version'], 4000)
      .then((result) => result.stdout.trim() || undefined)
      .catch(() => undefined);
    cached = { available: true, root, version };
    return cached;
  }
  cached = {
    available: false,
    because: 'The NIL SDK was not found. Set ANTIMATTER_NIL_SDK to the sdk directory.',
  };
  return cached;
}

/** Forget what was found, so a toolchain installed while the app is up is picked up. */
export const forgetMatrixToolchain = (): void => { cached = null; };

interface Captured { stdout: string; stderr: string; status: number | null; timedOut: boolean }

function capture(command: string, args: string[], timeout: number, cwd?: string): Promise<Captured> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    // Truncate as it arrives rather than afterwards: a program that prints without stopping
    // should cost a bounded amount of memory, not an unbounded one that is trimmed at the end.
    const take = (into: 'out' | 'err') => (chunk: Buffer) => {
      if (into === 'out') {
        if (stdout.length < MATRIX_MAX_OUTPUT) stdout += chunk.toString('utf8');
      } else if (stderr.length < MATRIX_MAX_OUTPUT) stderr += chunk.toString('utf8');
    };
    child.stdout.on('data', take('out'));
    child.stderr.on('data', take('err'));
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeout);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, status, timedOut });
    });
  });
}

/**
 * Pull the compiler's diagnostics out of its output.
 *
 * They are already excellent -- a code, a location, and a `help:` line that is usually the whole
 * answer -- so this only has to structure them. Worth doing rather than showing the raw text,
 * because the reader is often a model deciding what to write next, and a parsed diagnostic is
 * something it can act on rather than something it has to read.
 */
export function parseDiagnostics(raw: string): MatrixDiagnostic[] {
  const diagnostics: MatrixDiagnostic[] = [];
  const lines = raw.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const head = /^(error|warning)\[([A-Z]+\d+)\]:\s*(.*)$/.exec(lines[index]);
    if (!head) continue;
    const diagnostic: MatrixDiagnostic = {
      severity: head[1] === 'warning' ? 'warning' : 'error',
      code: head[2],
      message: head[3].trim(),
    };
    for (let look = index + 1; look < Math.min(index + 8, lines.length); look += 1) {
      const place = /-->\s*.*?:(\d+):(\d+)/.exec(lines[look]);
      if (place && diagnostic.line === undefined) {
        diagnostic.line = Number(place[1]);
        diagnostic.column = Number(place[2]);
      }
      const help = /=\s*help:\s*(.*)$/.exec(lines[look]);
      if (help && !diagnostic.help) diagnostic.help = help[1].trim();
      if (/^(error|warning)\[/.test(lines[look])) break;
    }
    diagnostics.push(diagnostic);
  }
  return diagnostics;
}

export async function runMatrix(source: string): Promise<MatrixRun> {
  const toolchain = await matrixToolchain();
  if (!toolchain.available || !toolchain.root) {
    return { outcome: 'unavailable', because: toolchain.because ?? 'No NIL SDK.' };
  }
  if (source.length > MATRIX_MAX_SOURCE) {
    return { outcome: 'invalid', raw: 'The program is too large to compile here.', diagnostics: [] };
  }

  const workspace = await mkdtemp(join(tmpdir(), 'antimatter-matrix-'));
  try {
    const sourcePath = join(workspace, 'program.matrix');
    const binary = join(workspace, 'program');
    await writeFile(sourcePath, source, 'utf8');

    const compiled = await capture(
      join(toolchain.root, 'nilcompiler'),
      ['-o', binary, sourcePath],
      MATRIX_TIMEOUT_MS,
      workspace,
    );
    const output = `${compiled.stdout}\n${compiled.stderr}`;
    const diagnostics = parseDiagnostics(output);
    // The compiler reports a successful exit even when it has refused the program, so the
    // artefact is the thing to believe rather than the status.
    if (!existsSync(binary) || diagnostics.some((one) => one.severity === 'error')) {
      return { outcome: 'invalid', diagnostics, raw: output.trim() };
    }

    const started = Date.now();
    const ran = await capture(binary, [], MATRIX_TIMEOUT_MS, workspace);
    const milliseconds = Date.now() - started;
    if (ran.timedOut) {
      return {
        outcome: 'threw',
        because: `The program was still running after ${MATRIX_TIMEOUT_MS / 1000} seconds and was stopped.`,
        output: ran.stdout,
        errors: ran.stderr,
      };
    }
    if (ran.status === null) {
      return { outcome: 'threw', because: 'The program was ended by a signal.', output: ran.stdout, errors: ran.stderr };
    }
    return { outcome: 'ran', output: ran.stdout, errors: ran.stderr, status: ran.status, milliseconds };
  } catch (error) {
    return {
      outcome: 'threw',
      because: error instanceof Error ? error.message : String(error),
      output: '',
      errors: '',
    };
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
  }
}

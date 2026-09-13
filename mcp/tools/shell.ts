import { spawn } from 'node:child_process';
import { cleanChildEnv } from '../child-env';
import { clip, num, str, type ToolDef } from '../types';
import { insideWorkspace } from '../workspace';

const MAX_OUTPUT_BYTES = 200_000;

interface CommandResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

/**
 * Runs a command in the workspace. This is the one tool that can do anything, which is why
 * Antimatter classifies it as "runs commands" and gates it behind an explicit approval.
 */
function execute(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<CommandResult> {
  return new Promise((resolve) => {
    const grouped = process.platform !== 'win32';
    const child = spawn(command, {
      cwd,
      shell: process.platform === 'win32' ? true : '/bin/bash',
      env: cleanChildEnv(),
      detached: grouped,
    });
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let settled = false;

    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', stop);
      resolve(result);
    };

    const stop = () => {
      truncated = true;
      try {
        if (grouped && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };

    const collect = (chunk: Buffer, into: 'out' | 'err') => {
      const text = chunk.toString('utf8');
      if (stdout.length + stderr.length > MAX_OUTPUT_BYTES) {
        truncated = true;
        return;
      }
      if (into === 'out') stdout += text;
      else stderr += text;
    };

    child.stdout.on('data', (chunk) => collect(chunk, 'out'));
    child.stderr.on('data', (chunk) => collect(chunk, 'err'));

    const timer = setTimeout(() => {
      stop();
    }, timeoutMs);

    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });

    child.on('error', (error) => {
      clearTimeout(timer);
      finish({ code: null, signal: null, stdout, stderr: `${stderr}${error.message}`, truncated });
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      finish({ code, signal, stdout, stderr, truncated });
    });
  });
}

export const shellTools: ToolDef[] = [
  {
    name: 'run_command',
    description:
      'Run a Bash command inside the workspace and return its exit code, stdout, and stderr. Use for builds, tests, scripts, inspection, and other non-interactive command-line work. Use open_path instead of terminal editors or long-lived GUI programs.',
    inputSchema: {
      type: 'object',
      properties: {
        command: str('The command line to run, for example "npm test".'),
        cwd: str('Directory to run in, relative to the workspace root.'),
        timeout_ms: num('Kill the command after this many milliseconds. Default 60000.'),
      },
      required: ['command'],
    },
    async run(args, { workspace, signal }) {
      const command = String(args.command ?? '').trim();
      if (!command) throw new Error('No command was given.');

      const cwd = insideWorkspace(workspace, args.cwd ?? '.');
      const timeout = Math.min(Number(args.timeout_ms) || 60_000, 300_000);
      const result = await execute(command, cwd, timeout, signal);

      const report = [
        `$ ${command}`,
        `[cwd] ${cwd}`,
        `[exit] ${result.signal ? `killed by ${result.signal}` : result.code}`,
        `--- stdout (${result.stdout.length} bytes) ---`,
        result.stdout.trimEnd(),
        `--- stderr (${result.stderr.length} bytes) ---`,
        result.stderr.trimEnd(),
      ];
      if (result.truncated) report.push('--- output truncated or command timed out ---');
      return clip(report.join('\n'));
    },
  },
];

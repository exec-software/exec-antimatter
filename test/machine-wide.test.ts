import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatRequest, StreamResult } from '../src/api/types';
import { installHint } from '../mcp/tools/shell';
import { runToolLoop, type StreamingProvider, type ToolActivity, type ToolRuntime } from '../src/main/toolLoop';
import { decide, machineWide } from '../src/main/toolPolicy';

const command = (line: string) => ({ command: line });

test('commands that reach past the project are recognised, with why', () => {
  // What qwen3-coder-next-80b ran in carbon 48f42447, with full access.
  assert.match(machineWide('run_command', command('pip3 install --break-system-packages pillow tk 2>&1 | tail -20')) ?? '', /break-system-packages/);
  assert.match(
    machineWide('run_command', command('apt-get update -qq && apt-get install -y -qq python3-pil.imagetk 2>&1 | tail -10')) ?? '',
    /operating system's packages/
  );

  for (const line of [
    'sudo apt install python3-pil.imagetk',
    'cd /x && sudo make install',
    'echo y | sudo tee /etc/hosts',
    'x=$(sudo cat /etc/shadow)',
    'apt-get -y install foo',
    'dpkg -i thing.deb',
    'pacman -Syu',
    'snap install code --classic',
    'npm install -g typescript',
    'npm i --global pnpm',
    'yarn global add serve',
    'pip install --user requests',
    'python3 -m pip install -q --user numpy',
  ]) {
    assert.ok(machineWide('run_command', command(line)), line);
  }
  assert.ok(machineWide('launch_program', command('sudo ./server')));
});

test('commands that stay in the project, or only mention those words, are left alone', () => {
  for (const line of [
    'python3 -m venv .venv && .venv/bin/pip install pillow',
    'pip3 install pillow',
    'npm install',
    'npm install --save-dev typescript',
    'grep -rn "sudo " docs',
    "grep -r 'apt-get install' README.md",
    'apt list --installed | grep pil',
    'apt-cache policy python3-pil',
    'dpkg -l | grep pil',
    'echo pseudo apt install',
    'cat notes/sudoers.md',
    'python3 gimp_clone/gimp_clone.py',
  ]) {
    assert.equal(machineWide('run_command', command(line)), null, line);
  }
  // Only command lines are read.
  assert.equal(machineWide('write_file', { path: 'install.sh', content: 'sudo apt install x', command: 'sudo x' }), null);
});

test('full access still asks about them; the other modes are unchanged', () => {
  const risky = command('pip3 install --break-system-packages pillow');
  const local = command('python3 -m venv .venv');
  assert.equal(decide('run_command', 'full', risky), 'ask');
  assert.equal(decide('run_command', 'full', local), 'allow');
  assert.equal(decide('run_command', 'full'), 'allow');
  assert.equal(decide('run_command', 'ask', risky), 'ask');
  assert.equal(decide('run_command', 'read', risky), 'deny');
  assert.equal(decide('run_command', { mode: 'full', workspaceConfirmed: false }, risky), 'deny');
});

const request: ChatRequest = {
  messages: [{ id: 'user', role: 'user', content: 'Make ImageTk available.' }],
  model: 'test',
  providerId: 'test',
  useTools: true,
};

function turn(line: string) {
  const ran: string[] = [];
  const results: StreamResult[] = [
    {
      content: '',
      toolCalls: [{ id: 'c1', type: 'function', function: { name: 'antimatter__run_command', arguments: JSON.stringify({ command: line }) } }],
    },
    { content: 'Understood.', toolCalls: [] },
  ];
  const provider: StreamingProvider = { stream: async () => results.shift()! };
  const runtime: ToolRuntime = {
    enabledTools: () => [
      {
        serverId: 'antimatter',
        serverName: 'Antimatter tools',
        tool: { name: 'run_command', description: 'Run Bash.', inputSchema: { type: 'object', properties: {} }, enabled: true },
      },
    ],
    async callTool(_server, _name, args) {
      ran.push(String(args.command));
      return { ok: true, text: 'exit 0' };
    },
  };
  return { provider, runtime, ran };
}

test('with full access, a machine-wide command is put to the person, who can say no', async () => {
  const model = turn('pip3 install --break-system-packages pillow');
  const asked: ToolActivity[] = [];
  const result = await runToolLoop({
    provider: model.provider,
    toolRuntime: model.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async (activity) => {
      asked.push(activity);
      return false;
    },
  });

  assert.equal(asked.length, 1);
  assert.match(asked[0].caution ?? '', /break-system-packages installs outside any virtual environment/);
  assert.deepEqual(model.ran, []);
  const told = result.transcript.find((message) => message.role === 'tool')?.content ?? '';
  assert.match(told, /^run_command was declined, so nothing ran\. It was put to the user because it reaches past the project/);
  assert.match(told, /python3 -m venv \.venv, then \.venv\/bin\/pip install <package>/);
});

test('with full access, what stays in the project still runs without asking', async () => {
  const model = turn('python3 -m venv .venv && .venv/bin/pip install pillow');
  let asked = 0;
  await runToolLoop({
    provider: model.provider,
    toolRuntime: model.runtime,
    request,
    runId: 'run',
    mode: 'full',
    onContent: () => undefined,
    onActivity: () => undefined,
    requestApproval: async () => {
      asked += 1;
      return true;
    },
  });
  assert.equal(asked, 0);
  assert.deepEqual(model.ran, ['python3 -m venv .venv && .venv/bin/pip install pillow']);
});

test('install failures come with the way out', () => {
  // pip on Ubuntu 24.04, refusing.
  const pep668 = 'error: externally-managed-environment\n\n× This environment is externally managed\n╰─> To install Python packages system-wide, try apt install';
  assert.match(installHint(pep668) ?? '', /^\[note\] pip will not install into this Python.*python3 -m venv \.venv/);
  assert.match(installHint('Defaulting to user installation because normal site-packages is not writeable') ?? '', /virtual/);

  // The launch that started it.
  const traceback =
    "Traceback (most recent call last):\n  File \"/work/gimp_clone.py\", line 9, in <module>\n" +
    "ImportError: cannot import name 'ImageTk' from 'PIL' (/usr/lib/python3/dist-packages/PIL/__init__.py). Did you mean: 'Image'?";
  assert.match(installHint(traceback) ?? '', /operating system's own Python packages.*ImageTk.*python3 -m venv \.venv/);

  const apt = 'E: Could not open lock file /var/lib/apt/lists/lock - open (13: Permission denied)';
  assert.match(installHint(apt) ?? '', /needs root, and installing system packages is the user's decision/);
  assert.match(installHint('sudo: a password is required') ?? '', /needs root/);

  assert.equal(installHint("ModuleNotFoundError: No module named 'numpy'"), null);
  assert.equal(installHint('[exit] 0\nall good'), null);
});

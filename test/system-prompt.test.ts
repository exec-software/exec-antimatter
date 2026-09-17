import assert from 'node:assert/strict';
import test from 'node:test';
import { systemPrompt } from '../src/main/prompt';

const at = (mode: 'full' | 'ask' | 'read', tools: string[]) =>
  systemPrompt({ workspace: '/work', workspaceConfirmed: true, mode, tools });

test('an agent whose every tool is named is not told it has "0 more"', () => {
  // The Shell runner's prompt read "run_command, read_file, list_directory and 0 more".
  const prompt = at('full', ['run_command', 'read_file', 'list_directory']);
  assert.match(prompt, /right now — run_command, read_file and list_directory\./);
  assert.doesNotMatch(prompt, /and 0 more/);

  assert.match(at('full', ['read_file']), /right now — read_file\./);
  assert.match(at('full', ['read_file', 'git_log', 'git_diff']), /right now — read_file and 2 more\./);
  assert.match(at('full', ['git_log', 'git_diff']), /right now — 2 of them\./);
});

test('a turn that can change things is told to install inside the project', () => {
  for (const mode of ['full', 'ask'] as const) {
    const prompt = at(mode, ['run_command']);
    assert.match(prompt, /inside the project — a virtual environment/, mode);
    assert.match(prompt, /--break-system-packages/, mode);
  }
  // Read-only turns install nothing, so the advice would only be noise there.
  assert.doesNotMatch(at('read', ['read_file']), /virtual environment/);
});

test('launch_program is explained only where it is offered', () => {
  const offered = at('full', ['run_command', 'launch_program', 'write_file']);
  assert.match(offered, /run_command, launch_program and write_file\./);
  assert.match(offered, /goes through launch_program, which starts it, checks that it stays up/);
  assert.doesNotMatch(at('full', ['run_command']), /launch_program/);
});

test('start_agent is explained only where it is offered, as work that runs alongside the turn', () => {
  const offered = at('ask', ['read_file', 'start_agent', 'wait_for_agents']);
  assert.match(offered, /right now — start_agent, read_file and 1 more\./);
  assert.match(offered, /returns at once: the agent works alongside you while you carry on with your own part/);
  assert.match(offered, /Your turn does not end while an agent you started is still working/);
  assert.doesNotMatch(at('ask', ['read_file']), /start_agent|wait_for_agents/);
});

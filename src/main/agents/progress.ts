import type { BuiltinMcpTool, ToolCallResult } from '../mcp';
import type { ToolRuntime } from '../toolLoop';
import type { NotifyPolicy, Task, TaskRun } from './types';

/**
 * How a scheduled run says whether anything happened.
 *
 * A monitor is useful in proportion to how rarely it speaks. Tasks written for the old system
 * say so in their own briefs -- one in the wild reads "stay quiet for routine progress and
 * notify for a material milestone, verified failure or real stall" -- and the agent would
 * faithfully decide which it was and then have no way whatever to tell anybody. Every run
 * settled identically: a one-line summary of rounds and tool calls, overwritten by the next run,
 * and a carbon nobody had been told to open.
 *
 * So the judgement the brief asks for becomes a tool call. `report_progress` is the run's only
 * channel to the person, and the run is expected to call it exactly once, including to say that
 * nothing has changed -- `notable: false` is a real answer and a quiet run is a successful one.
 *
 * The tool is offered only to a run that has somewhere to send it (a task with a notify policy
 * other than `never`), which is why it lives in a wrapper rather than in the agent's allowlist.
 */

export const SERVER_ID = 'antimatter.progress';
export const SERVER_NAME = 'Progress';
export const REPORT_PROGRESS = 'report_progress';

/** What the run decided, if it decided anything. */
export interface Progress {
  notable: boolean;
  note: string;
  /** The run called the tool. A run that never calls it gets a derived result instead. */
  reported: boolean;
}

const MAX_NOTE_CHARS = 2_000;

export function definition(previous: TaskRun | null): BuiltinMcpTool {
  const last = previous
    ? [
        '',
        `Your last run ended ${new Date(previous.finishedAt).toLocaleString()} and reported:`,
        previous.note ? `  "${previous.note}"` : '  (nothing)',
        previous.notable ? '  It was sent to the user as notable.' : '  It was not notable, so the user was not interrupted.',
        'Do not report the same thing again unless it has changed or got worse.',
      ].join('\n')
    : '';

  return {
    name: REPORT_PROGRESS,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: [
      'Say what this run found, and whether it is worth interrupting the user for. Call this exactly once,',
      'before you finish, whatever you found — including when nothing has changed.',
      '',
      'Set notable to true for something the user would want to know now: a milestone reached, a real',
      'failure or stall, a measurement outside its expected range, work that has finished, a decision only',
      'they can make. Set it to false for routine progress — still running, still healthy, nothing new.',
      'A false report is recorded in the task\'s history and shown if they look, and does not interrupt them.',
      '',
      'Being wrong in either direction has a cost. A monitor that calls every run notable is one the user',
      'turns off; a monitor that stays quiet through a failure is worse than none.',
      last,
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        notable: {
          type: 'boolean',
          description: 'True when the user should be told now. False for routine progress.',
        },
        note: {
          type: 'string',
          description:
            'One or two sentences, written for the user and readable on its own: what you found, with the ' +
            'number or state that shows it. Not "monitoring continues" — say what the state actually is.',
        },
      },
      required: ['notable', 'note'],
    },
    enabled: true,
  };
}

/**
 * Serves `report_progress` to one run and remembers what it said.
 *
 * Outermost of the run's wrappers, like the conversation's own memory tools, so that nothing the
 * run delegates to can speak for it.
 */
export function withProgress(
  runtime: ToolRuntime,
  previous: TaskRun | null
): { runtime: ToolRuntime; progress(): Progress } {
  let reported: Progress | null = null;

  const call = (args: Record<string, unknown>): ToolCallResult => {
    const notable = args.notable === true;
    const raw = typeof args.note === 'string' ? args.note.trim() : '';
    if (!raw) {
      return { ok: false, text: 'A progress report needs a note: one or two sentences the user can read on its own.', attempted: true };
    }
    const note = raw.length > MAX_NOTE_CHARS ? `${raw.slice(0, MAX_NOTE_CHARS).trimEnd()}…` : raw;
    // A run that reports twice has changed its mind, and the later call is the one that counts.
    reported = { notable, note, reported: true };
    return {
      ok: true,
      text: notable
        ? 'Recorded, and the user will be told. Finish your run; do not also repeat this in your reply.'
        : 'Recorded as routine. The user is not being interrupted. Finish your run.',
      attempted: true,
    };
  };

  return {
    runtime: {
      ...runtime,
      enabledTools: () => [
        ...runtime.enabledTools(),
        { serverId: SERVER_ID, serverName: SERVER_NAME, tool: definition(previous) },
      ],
      prepareTool: runtime.prepareTool
        ? async (serverId, toolName, args, options) =>
            serverId === SERVER_ID ? { args } : runtime.prepareTool!(serverId, toolName, args, options)
        : undefined,
      callTool: (serverId, toolName, args, options) => {
        if (serverId !== SERVER_ID) return runtime.callTool(serverId, toolName, args, options);
        if (toolName === REPORT_PROGRESS) return Promise.resolve(call(args));
        return Promise.resolve({ ok: false, text: `Antimatter has no progress tool named ${toolName}.`, attempted: false });
      },
      connectionErrors: () => runtime.connectionErrors?.() ?? [],
    },
    progress: () => reported ?? { notable: false, note: '', reported: false },
  };
}

/**
 * Whether a run's outcome should reach the person, and what to say.
 *
 * A run that failed is notable whether or not it managed to say so: a monitor whose own run
 * broke has stopped monitoring, and that is exactly the state a person needs to hear about
 * rather than discover days later from a stale history.
 */
export function shouldNotify(
  policy: NotifyPolicy,
  outcome: { ok: boolean; error?: string | null },
  progress: Progress
): { notify: boolean; note: string } {
  const note = progress.note || (outcome.ok ? '' : outcome.error?.trim() || 'The run failed without saying why.');
  if (policy === 'never') return { notify: false, note };
  if (!outcome.ok) return { notify: true, note };
  if (policy === 'always') return { notify: true, note };
  return { notify: progress.notable, note };
}

/** Whether this task's runs should be offered the tool at all. */
export const wants = (task: Task): boolean => task.spec !== null && task.notify !== 'never';

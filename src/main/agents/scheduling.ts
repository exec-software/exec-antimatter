import type { BuiltinMcpTool, ToolCallResult } from '../mcp';
import * as schedule from './schedule';
import * as tasks from './tasks';
import type { AgentDefinition, NotifyPolicy, Task, TaskReply } from './types';

/**
 * Scheduling as a tool of the conversation's own model.
 *
 * Antimatter could already run work on a schedule, and Atoma could already hand work to an
 * agent — but not both. `everyMinutes` had exactly one caller in the whole codebase, the Tasks
 * panel, so a schedule was something a person built in a form. Asked in chat to keep an eye on a
 * training run, the best Atoma could do was start an agent that looked once, report what it saw,
 * and leave nothing behind that would look again.
 *
 * These tools close that. They are served here, beside the delegation tools, for the same two
 * reasons given there: they need the app's own queue, and an agent must never be offered them.
 * A scheduled run that could create scheduled runs has no bottom, and unlike a runaway subagent
 * it would outlive the turn that started it.
 *
 * The conversation keeps the schedule it creates: `notifyTo` records the thread, so a run that
 * finds something has somewhere to say it, and the person hears about it where they asked.
 */

export const SERVER_ID = 'antimatter.scheduling';
export const SERVER_NAME = 'Schedules';
export const SCHEDULE_TASK = 'schedule_task';
export const LIST_SCHEDULES = 'list_schedules';
export const UPDATE_SCHEDULE = 'update_schedule';
export const CANCEL_SCHEDULE = 'cancel_schedule';

export interface SchedulingContext {
  threadId: string;
  messageId: string;
  workspace: string;
  /** Whether a person actually nominated this workspace; unattended work needs one that they did. */
  workspaceConfirmed: boolean;
  /** Something changed, so the queue's worker should look again. */
  changed(): void;
}

const NOTIFY_VALUES: NotifyPolicy[] = ['always', 'notable', 'never'];

const SCHEDULE_FORMS = [
  '  "every 30 minutes"      — thirty minutes after each run finishes. Runs never overlap. Use this for a monitor.',
  '  "every 2 hours on the clock" — on a fixed grid, so the time of day stays put even when a run is slow.',
  '  "daily at 09:00", "weekdays at 18:30", "monday at 07:15"',
  '  "0 */4 * * *"           — a five-field cron expression, in local time.',
].join('\n');

export function scheduleDefinition(agents: AgentDefinition[]): BuiltinMcpTool {
  return {
    name: SCHEDULE_TASK,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description: [
      'Set up work that runs by itself, now and again, without you or the user present. Use this when the',
      'user wants something watched, checked or done repeatedly: a training run followed to completion, a',
      'build checked each morning, a log watched for a failure.',
      '',
      'This is not start_agent. start_agent runs once, now, and reports into this turn. A scheduled task',
      'outlives this conversation: it runs on its own, as many times as its schedule says, and tells the',
      'user when it finds something worth telling them. Use start_agent to find something out now; use this',
      'to keep finding it out.',
      '',
      'The brief is everything the run gets. It has no memory of this conversation and cannot ask anything,',
      'so write what to look at, where, what normal looks like, and what would be worth interrupting the',
      'user for. Each run is told what the previous run reported, so write it to notice change.',
      '',
      'Schedules:',
      SCHEDULE_FORMS,
      '',
      'Tell the user what you set up and when it will first run. They can see and change it in the Tasks',
      'panel, and you can change it with update_schedule or stop it with cancel_schedule.',
      '',
      'Agents:',
      agents.map((agent) => `  ${agent.id} — ${agent.description}`).join('\n'),
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string', enum: agents.map((agent) => agent.id), description: 'The agent, by id.' },
        task: {
          type: 'string',
          description:
            'The whole brief for one run: what to check, where, what counts as normal, and what is worth ' +
            'interrupting the user for. The run reads nothing else.',
        },
        title: { type: 'string', description: 'A label of six words or fewer, shown in the Tasks panel.' },
        schedule: {
          type: 'string',
          description: `When it runs. One of:\n${SCHEDULE_FORMS}`,
        },
        notify: {
          type: 'string',
          enum: NOTIFY_VALUES,
          description:
            'When the user hears about a run. "notable" (the default) lets each run decide, and is right ' +
            'for a monitor. "always" tells them every result. "never" keeps everything in the task history ' +
            'for them to read. A failed run always reaches them unless this is "never".',
        },
      },
      required: ['agent', 'task', 'schedule'],
    },
    enabled: true,
  };
}

export function listDefinition(): BuiltinMcpTool {
  return {
    name: LIST_SCHEDULES,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      'List the scheduled tasks on this computer: what each one does, when it next runs, and what its ' +
      'recent runs found. Use this before creating one that might already exist, and to answer the user ' +
      'when they ask what is being watched or what a monitor has been saying.',
    inputSchema: {
      type: 'object',
      properties: {
        runs: {
          type: 'number',
          description: 'How many recent runs to include per task, newest first. Default 3, maximum 20.',
        },
      },
    },
    enabled: true,
  };
}

export function updateDefinition(): BuiltinMcpTool {
  return {
    name: UPDATE_SCHEDULE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description:
      'Change a scheduled task: its timing, how often it speaks, whether it is paused, or its brief. ' +
      'Pausing stops future runs and keeps everything else, which is what the user means by "stop watching ' +
      'for now". Give only what changes.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task id from schedule_task or list_schedules.' },
        schedule: { type: 'string', description: `A new schedule. One of:\n${SCHEDULE_FORMS}` },
        notify: { type: 'string', enum: NOTIFY_VALUES, description: 'When the user hears about a run.' },
        paused: { type: 'boolean', description: 'True to stop future runs; false to resume. A run in progress finishes either way.' },
        task_brief: { type: 'string', description: 'A replacement brief for each run.' },
        title: { type: 'string', description: 'A replacement label.' },
      },
      required: ['task'],
    },
    enabled: true,
  };
}

export function cancelDefinition(): BuiltinMcpTool {
  return {
    name: CANCEL_SCHEDULE,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description:
      'Stop a scheduled task for good and remove it from the queue. Its run history and transcripts are ' +
      'kept. Prefer pausing with update_schedule when the user may want it back.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The task id from schedule_task or list_schedules.' },
      },
      required: ['task'],
    },
    enabled: true,
  };
}

export const definitions = (agents: AgentDefinition[]): BuiltinMcpTool[] => [
  scheduleDefinition(agents),
  listDefinition(),
  updateDefinition(),
  cancelDefinition(),
];

/* ---- handlers ---------------------------------------------------------------------------- */

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const fail = (message: string): ToolCallResult => ({ ok: false, text: message, attempted: true });

/** The first clause of the brief, when the model did not name the task. */
const label = (brief: string): string => {
  const first = brief.split(/[.\n!?]/)[0]?.trim() ?? '';
  return first.length > 58 ? `${first.slice(0, 55).trimEnd()}…` : first || 'Scheduled task';
};

const when = (at: number | null): string => (at === null ? 'not scheduled' : new Date(at).toLocaleString());

/** One task, as the model should read it. */
function render(task: Task, runCount: number): string {
  const lines = [
    `${task.id} — ${task.title}`,
    `  agent: ${task.agentId} · ${task.schedule ?? 'one-off'}${task.paused ? ' · PAUSED' : ''}`,
    `  next run: ${task.paused ? 'paused' : when(task.dueAt)} · tells the user: ${task.notify}`,
    `  workspace: ${task.workspace ?? 'the app workspace at run time'}`,
  ];
  if (!task.runs.length) lines.push('  no runs yet');
  for (const run of task.runs.slice(0, runCount)) {
    const mark = run.error ? 'failed' : run.notable ? 'notable' : 'routine';
    lines.push(`  ${new Date(run.finishedAt).toLocaleString()} [${mark}] ${run.note || run.error || run.summary || '—'}`);
  }
  return lines.join('\n');
}

export function handle(toolName: string, args: Record<string, unknown>, context: SchedulingContext): ToolCallResult {
  if (toolName === SCHEDULE_TASK) return create(args, context);
  if (toolName === LIST_SCHEDULES) return listAll(args);
  if (toolName === UPDATE_SCHEDULE) return change(args, context);
  if (toolName === CANCEL_SCHEDULE) return drop(args, context);
  return { ok: false, text: `Antimatter has no scheduling tool named ${toolName}.`, attempted: false };
}

function create(args: Record<string, unknown>, context: SchedulingContext): ToolCallResult {
  const agentId = text(args.agent);
  const brief = text(args.task);
  const scheduleText = text(args.schedule);
  if (!agentId) return fail('Name the agent to run this, by id.');
  if (!brief) return fail('A scheduled task needs a brief: the run reads nothing but this.');
  if (!scheduleText) return fail(`A scheduled task needs a schedule. One of:\n${SCHEDULE_FORMS}`);

  const notify = text(args.notify) as NotifyPolicy;
  if (notify && !NOTIFY_VALUES.includes(notify)) {
    return fail(`notify must be one of ${NOTIFY_VALUES.join(', ')}.`);
  }

  // Unattended work writes into a directory with nobody watching, so it must be one the person
  // actually chose rather than whatever the shell happened to be pointing at.
  if (!context.workspaceConfirmed) {
    return fail(
      'This conversation has no confirmed workspace, and unattended work needs one. Ask the user to open ' +
        'the project they want watched, then set the schedule up again.'
    );
  }

  let spec;
  try {
    spec = schedule.parse(scheduleText);
  } catch (error) {
    return fail((error as Error).message);
  }

  const reply: TaskReply = { threadId: context.threadId, messageId: context.messageId };
  let task: Task;
  try {
    task = tasks.add({
      agentId,
      title: text(args.title) || label(brief),
      prompt: brief,
      source: 'schedule',
      workspace: context.workspace,
      spec,
      notify: notify || 'notable',
      notifyTo: reply,
    });
  } catch (error) {
    return fail((error as Error).message);
  }
  context.changed();

  return {
    ok: true,
    text: [
      `Scheduled "${task.title}" (${task.id}).`,
      `${task.schedule}, running ${agentId} in ${task.workspace}.`,
      `First run: ${when(task.dueAt)}.`,
      `It will tell the user: ${task.notify}.`,
      '',
      'Tell the user what you set up and when it first runs. Do not wait for it — it runs on its own, and',
      'this turn should end.',
    ].join('\n'),
    attempted: true,
  };
}

function listAll(args: Record<string, unknown>): ToolCallResult {
  const asked = typeof args.runs === 'number' ? Math.trunc(args.runs) : 3;
  const runCount = Math.max(0, Math.min(20, asked));
  const all = tasks.schedules();
  if (!all.length) {
    return { ok: true, text: 'No scheduled tasks on this computer.', attempted: true };
  }
  return {
    ok: true,
    text: [`${all.length} scheduled task(s):`, '', ...all.map((task) => render(task, runCount))].join('\n'),
    attempted: true,
  };
}

/** Finds a task by its id or an unambiguous prefix of it, which is what a model tends to send. */
function locate(id: string): { task: Task | null; error?: string } {
  if (!id) return { task: null, error: 'Name the task by the id schedule_task or list_schedules gave you.' };
  const exact = tasks.find(id);
  if (exact) return { task: exact };
  const matches = tasks.schedules().filter((task) => task.id.startsWith(id));
  if (matches.length === 1) return { task: matches[0] };
  if (matches.length > 1) return { task: null, error: `"${id}" matches ${matches.length} tasks. Use the whole id.` };
  return { task: null, error: `No scheduled task has the id "${id}". Call list_schedules to see them.` };
}

function change(args: Record<string, unknown>, context: SchedulingContext): ToolCallResult {
  const found = locate(text(args.task));
  if (!found.task) return fail(found.error!);
  const task = found.task;

  const notify = text(args.notify) as NotifyPolicy;
  if (notify && !NOTIFY_VALUES.includes(notify)) return fail(`notify must be one of ${NOTIFY_VALUES.join(', ')}.`);

  const scheduleText = text(args.schedule);
  const brief = text(args.task_brief);
  const title = text(args.title);
  const pausing = typeof args.paused === 'boolean' ? (args.paused as boolean) : null;
  if (!scheduleText && !brief && !title && !notify && pausing === null) {
    return fail('Nothing to change. Give a schedule, a notify policy, a brief, a title, or paused.');
  }

  try {
    let updated = task;
    if (scheduleText || brief || title || notify) {
      updated = tasks.reschedule(task.id, {
        ...(scheduleText ? { scheduleText } : {}),
        ...(brief ? { prompt: brief } : {}),
        ...(title ? { title } : {}),
        ...(notify ? { notify } : {}),
      });
    }
    if (pausing !== null) updated = tasks.setSchedulePaused(task.id, pausing);
    context.changed();
    return { ok: true, text: `Updated.\n${render(updated, 2)}`, attempted: true };
  } catch (error) {
    return fail((error as Error).message);
  }
}

function drop(args: Record<string, unknown>, context: SchedulingContext): ToolCallResult {
  const found = locate(text(args.task));
  if (!found.task) return fail(found.error!);
  if (found.task.state === 'running') {
    return fail(
      `"${found.task.title}" is running right now. Pause it with update_schedule and it will stop after ` +
        'this run; cancelling a run in progress loses its work.'
    );
  }
  tasks.remove(found.task.id);
  context.changed();
  return { ok: true, text: `Removed "${found.task.title}". Its history and transcripts are kept.`, attempted: true };
}

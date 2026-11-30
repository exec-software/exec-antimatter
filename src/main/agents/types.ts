import type { AccessMode } from '../../api/types';
import type { ScheduleSpec } from './schedule';

/**
 * Agents and the work they are given.
 *
 * An agent here is a profile, not a process: a name, a brief, the model that suits it and the
 * tools it is allowed to touch. Dispatching one runs a turn through the same provider and tool
 * loop the chat window uses, in a workspace chosen for the task. That is what makes "hundreds of
 * specialised agents" a data problem rather than a code one — a new agent is a file, not a
 * subclass.
 */

export interface AgentDefinition {
  id: string;
  name: string;
  /** One line. The router reads these to decide who a task belongs to, so it must be specific. */
  description: string;
  /** Free-form labels: code, assets, research. Used for grouping and for routing hints. */
  tags: string[];
  /** Source name and model id, when this agent needs a particular one. Otherwise the default. */
  provider: string | null;
  model: string | null;
  /**
   * Tool names this agent may call. Empty means everything the policy already allows — an
   * allowlist here narrows, it never widens, so an agent cannot grant itself anything.
   */
  tools: string[];
  maxRounds: number;
  /**
   * What this agent is permitted to do when nobody is watching.
   *
   * It has to be per-agent. A run is unattended by definition, so there is no one to answer an
   * approval prompt: under 'ask' every write and every command is refused, which is right for a
   * reviewer and useless for a test writer. Declaring it here makes the trade visible in the
   * agent's own file instead of hiding it in the runner, and the tool allowlist still bounds
   * what 'full' can reach.
   */
  access: AccessMode;
  /** The standing brief, prepended to whatever the task asks for. */
  prompt: string;
  /** Where the definition came from, so the UI can say what is editable. */
  path: string;
  builtin: boolean;
}

export type TaskState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/**
 * Who asked. `chat` is the conversation's own model handing part of its turn to a specialist; the
 * turn waits for it, so unlike the others it is never queued and never resumed after a restart.
 * `impulse` is the only one nobody asked for at all — see `src/api/impulse.ts`. It is recorded
 * distinctly because "what has this thing done on its own?" is the first question anyone will
 * have about the impulse loop, and it is unanswerable if its work is filed as `manual`.
 */
export type TaskSource = 'manual' | 'schedule' | 'router' | 'chat' | 'impulse';

/**
 * Where a routed task's answer belongs once it exists.
 *
 * A turn the router hands off ends in the conversation with a note naming who took it — and,
 * before this, ended there for good. The answer went to the run's carbon and nowhere else, so
 * the thread stopped at the handoff in Transcript, Atlas and Research alike, and the only copy
 * lived in a file nobody had been told to open. The address is recorded when the task is queued
 * because by the time it finishes the turn that created it is long over.
 */
export interface TaskReply {
  threadId: string;
  /** The assistant row the handoff note was written to. The answer joins that same row. */
  messageId: string;
}

/**
 * The chat turn a subagent is working for.
 *
 * Not a reply address: the turn is still open and receives the report as a tool result. This is
 * what lets the conversation list its subagents, and lets the run's record join the
 * conversation's carbon.
 */
export interface TaskParent {
  threadId: string;
  /** The assistant message whose turn called start_agent. */
  messageId: string;
}

/**
 * What a run should do about telling the person.
 *
 * A monitor is useful exactly to the extent that it is quiet. Watching a training run means
 * dozens of runs that find nothing and one that finds something, so `notable` is the default:
 * the run says whether what it found is worth an interruption, and only then does anything
 * reach the conversation or the desktop. `always` is for a task whose every result you want to
 * read, and `never` for one you will go and look at yourself.
 *
 * Before this existed the instruction lived in the prompt -- tasks in the wild say "stay quiet
 * for routine progress and notify for a material milestone" -- with nothing at all on the
 * receiving end. The agent obediently decided what was notable and then had no way to say so.
 */
export type NotifyPolicy = 'always' | 'notable' | 'never';

/**
 * One run of a task.
 *
 * A repeating task used to overwrite `summary`, `error` and `carbonId` on every run, so a
 * monitor that had been watching something for three days could tell you about the last twenty
 * minutes of it and nothing else. Progress is a sequence; one slot cannot hold it.
 */
export interface TaskRun {
  startedAt: number;
  finishedAt: number;
  ok: boolean;
  /** Rounds and tool calls, as the runner counts them. */
  summary: string | null;
  error: string | null;
  /** This run's own conversation record, so any run in the history can be opened. */
  carbonId: string | null;
  /** The run judged this result worth interrupting for. */
  notable: boolean;
  /** What it wanted to say, when it said anything. */
  note: string | null;
}

export interface Task {
  id: string;
  agentId: string;
  title: string;
  /** What this particular run is being asked to do. */
  prompt: string;
  source: TaskSource;
  /** The conversation turn waiting on this run, or null when nothing is waiting. */
  reply: TaskReply | null;
  /** The chat turn this run is part of, for work the conversation's model handed out itself. */
  parent: TaskParent | null;
  state: TaskState;
  /** The directory the run works in. Inherited from the shell unless the task names one. */
  workspace: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** The conversation record for this run, so its session can be opened and read. */
  carbonId: string | null;
  /**
   * A short human label for the schedule, shown in the queue. Derived from `spec`; kept as its
   * own field because rows written before specs existed have only this.
   */
  schedule: string | null;
  /** How this task repeats, or null for one-shot work. The authority; `schedule` only describes it. */
  spec: ScheduleSpec | null;
  /** A paused schedule keeps its configuration and history but cannot be claimed again. */
  paused: boolean;
  /** When a scheduled task is next due. */
  dueAt: number | null;
  error: string | null;
  /** Rounds and tool calls, once it has run. The latest run's; the sequence is in `runs`. */
  summary: string | null;
  /** This task's runs, newest first and bounded. Empty until it has run once. */
  runs: TaskRun[];
  /** When a run should interrupt the person. */
  notify: NotifyPolicy;
  /**
   * Where a notable run should speak.
   *
   * Unlike `reply`, nothing is waiting: the turn that asked for the schedule ended days ago.
   * This is the thread a run posts into when it has something to say, which is what makes a
   * schedule Atoma set up feel like Atoma reporting back rather than a file to go and find.
   */
  notifyTo: TaskReply | null;
}

export interface AgentActivity {
  taskId: string;
  agentId: string;
  agentName: string;
  title: string;
  state: TaskState;
  startedAt: number | null;
  carbonId: string | null;
}

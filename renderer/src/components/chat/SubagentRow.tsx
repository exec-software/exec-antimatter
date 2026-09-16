import { ChevronRight } from 'lucide-react';
import { formatElapsedMilliseconds } from '../../lib/duration';
import { useNow } from '../../lib/useNow';
import { useAgentDefinitions, useAgentTask } from '../../plugins/agents/store';
import type { AgentTask, ToolActivity, ToolStatus } from '../../types';
import { AgentGlyph } from './AgentGlyph';
import { useConversationUi } from './conversationUi';

interface Props {
  activity: ToolActivity;
  /** True only while the turn that made this call is still running. */
  isActive: boolean;
}

const argsOf = (activity: ToolActivity): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(activity.args || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export type SubagentPhase = 'starting' | 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

/**
 * Where a subagent stands, from the task when the store has it and from the call otherwise.
 * The task is the better witness: the call only learns how the run went when the run is over.
 *
 * `started` is whether the call had become a task yet; `turnIsActive` whether the turn that made
 * it is still running, without which a call still marked running was cut off.
 */
export function subagentPhase(
  call: { status: ToolStatus; started: boolean },
  task: AgentTask | null,
  turnIsActive: boolean
): SubagentPhase {
  if (task) return task.state === 'running' || task.state === 'queued' ? 'running' : task.state;
  if (call.status === 'running' || call.status === 'pending') {
    if (!turnIsActive) return 'interrupted';
    return call.started ? 'running' : 'starting';
  }
  return call.status === 'done' ? 'done' : 'failed';
}

export const PHASE_LABEL: Record<SubagentPhase, string> = {
  starting: 'Starting',
  running: 'Running',
  done: 'Done',
  failed: 'Stopped',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

/** A run_agent call, drawn as the agent it started rather than as a tool with arguments. */
export function SubagentRow({ activity, isActive }: Props) {
  const ref = activity.subagent;
  const args = argsOf(activity);
  const agentId = ref?.agentId ?? (typeof args.agent === 'string' ? args.agent : 'agent');
  const task = useAgentTask(ref?.taskId ?? null);
  const definitions = useAgentDefinitions();
  const definition = definitions.find((agent) => agent.id === agentId);
  const phase = subagentPhase({ status: activity.status, started: !!ref }, task, isActive);
  const running = phase === 'running' || phase === 'starting';
  const now = useNow(running);
  const { openSubagent } = useConversationUi();

  const name = ref?.agentName ?? definition?.name ?? agentId;
  const title = ref?.title ?? (typeof args.title === 'string' ? args.title : '');
  const brief = typeof args.task === 'string' ? args.task : '';
  const startedAt = task?.startedAt ?? null;
  const elapsed = startedAt ? formatElapsedMilliseconds((running ? now : task?.finishedAt ?? now) - startedAt) : '';
  const trouble = phase === 'failed' || phase === 'interrupted';

  return (
    <button
      type="button"
      disabled={!ref}
      onClick={() => ref && openSubagent(ref.taskId)}
      title={brief || title || name}
      className="-ml-1 flex min-h-8 w-[calc(100%+0.25rem)] min-w-0 items-center gap-2 rounded px-1 py-1 text-left transition enabled:hover:bg-surface-3/50 disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
    >
      <AgentGlyph agentId={agentId} tags={definition?.tags} size={18} active={running} />
      <span className="shrink-0 text-[13px] font-medium text-ink">{name}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{title || brief}</span>
      <span
        className={`shrink-0 text-[11px] tabular-nums ${trouble ? 'text-danger' : running ? 'shimmer-text font-medium' : 'text-ink-3'}`}
      >
        {running && elapsed ? elapsed : PHASE_LABEL[phase]}
      </span>
      {ref && <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-ink-3" />}
    </button>
  );
}

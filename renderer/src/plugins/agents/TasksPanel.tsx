import { useEffect, useState } from 'react';
import { ArrowLeft, CircleStop, Clock, ListTodo, Send, Sparkles, Trash2, Wand2 } from 'lucide-react';
import type { AgentTask } from '../../types';
import { useShell } from '../shell';
import { actions, useAgents } from './store';
import { relativeTime, STATES, subtitle } from './presentation';

/**
 * The queue.
 *
 * Everything an agent has been asked to do, whoever asked: a dispatch by hand, a route decided
 * by the main model, a scheduled run coming round again. One list, because the question people
 * actually have is "what is being worked on", and a schedule kept in its own tab makes that
 * question unanswerable without checking two places.
 */

const field = 'w-full rounded-md border border-line bg-surface-3 px-2 py-1.5 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none';
const label = 'mb-1 block text-[10px] font-medium uppercase tracking-wide text-ink-3';
const button = 'flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:opacity-40';

/** Lets a running task show a ticking duration without the whole panel re-rendering on a timer. */
function useTicker(active: boolean): void {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => bump((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
}

function Composer({ onDone }: { onDone(): void }) {
  const state = useAgents();
  const { workspace, sources } = useShell();
  const [text, setText] = useState('');
  const [agentId, setAgentId] = useState('');
  const [everyMinutes, setEvery] = useState('');

  const submit = async () => {
    const prompt = text.trim();
    if (!prompt) return;
    const minutes = everyMinutes.trim() ? Number(everyMinutes) : null;
    // An agent that pins no model should answer on whatever you are talking to.
    await window.electronAPI.agents.useSource(sources.activeProviderId, sources.activeModelId);

    if (agentId) {
      await actions.dispatch({
        agentId,
        // The first clause is a better label than a truncation of the whole brief.
        title: prompt.split(/[.\n]/)[0]?.slice(0, 58) || 'Untitled task',
        prompt,
        source: minutes ? 'schedule' : 'manual',
        workspace,
        everyMinutes: minutes,
      });
    } else {
      // No agent chosen: let the main model decide who this belongs to.
      await actions.route(prompt, workspace);
    }
    setText('');
    setEvery('');
    onDone();
  };

  return (
    <div className="min-w-0 space-y-2 border-b border-line p-2.5">
      <div>
        <label className={label}>What needs doing</label>
        <textarea
          rows={3}
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit();
          }}
          placeholder="Review the changes in src/main and flag anything that can throw."
          className={`${field} resize-y font-sans`}
        />
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <div className="min-w-0">
          <label className={label}>Agent</label>
          <select value={agentId} onChange={(event) => setAgentId(event.target.value)} className={field}>
            <option value="">Let the router choose</option>
            {state.agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label className={label}>Repeat (minutes)</label>
          <input
            value={everyMinutes}
            onChange={(event) => setEvery(event.target.value.replace(/[^0-9]/g, ''))}
            placeholder="once"
            className={field}
          />
        </div>
      </div>
      <p className="truncate text-[10px] text-ink-3" title={workspace ?? undefined}>
        {workspace ? `Runs in ${workspace}` : 'Runs in the current workspace'}
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={!text.trim() || state.working}
          onClick={() => void submit()}
          className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-surface-0 transition hover:bg-primary-strong disabled:opacity-40"
        >
          {agentId ? <Send size={12} /> : <Wand2 size={12} />}
          {agentId ? 'Dispatch' : 'Route it'}
        </button>
        <button type="button" onClick={onDone} className={button}>
          Cancel
        </button>
        <span className="ml-auto text-[10px] text-ink-3">⌘↵</span>
      </div>
    </div>
  );
}

function Session({ task, onBack }: { task: AgentTask; onBack(): void }) {
  const state = useAgents();
  useTicker(task.state === 'running');

  const look = STATES[task.state];
  const live = state.streaming[task.id] ?? '';
  // The carbon is the record; live text is what has arrived since it was last written.
  const body = state.session?.markdown ?? (live || null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 border-b border-line px-2.5 py-1.5">
        <button type="button" onClick={onBack} className="rounded p-0.5 text-ink-3 transition hover:text-ink">
          <ArrowLeft size={13} />
        </button>
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink" title={task.title}>
          {task.title}
        </span>
        <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${look.chip}`}>{look.label}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="min-w-0 space-y-1 border-b border-line-soft px-2.5 py-2 text-[10px] text-ink-3">
          <p>{subtitle(task, state.agents.find((agent) => agent.id === task.agentId)?.name ?? task.agentId)}</p>
          {task.workspace && <p className="truncate font-mono" title={task.workspace}>{task.workspace}</p>}
          {task.error && <p className="whitespace-pre-wrap text-danger">{task.error}</p>}
          {state.session?.path && (
            <p className="truncate font-mono" title={state.session.path}>
              {state.session.path}
            </p>
          )}
        </div>

        {body ? (
          <pre className="whitespace-pre-wrap break-words px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-2">
            {body}
            {task.state === 'running' && live && state.session?.markdown ? `\n\n${live}` : ''}
          </pre>
        ) : (
          <p className="px-2.5 py-3 text-[11px] text-ink-3">
            {task.state === 'queued' ? 'Nothing yet — it has not started.' : 'No transcript was recorded.'}
          </p>
        )}
      </div>

      {(task.state === 'running' || task.state === 'queued') && (
        <div className="shrink-0 border-t border-line px-2.5 py-1.5">
          <button type="button" onClick={() => void actions.cancelTask(task.id)} className={button}>
            <CircleStop size={12} />
            Stop
          </button>
        </div>
      )}
    </div>
  );
}

function Row({ task }: { task: AgentTask }) {
  const state = useAgents();
  useTicker(task.state === 'running');

  const look = STATES[task.state];
  const agentName = state.agents.find((agent) => agent.id === task.agentId)?.name ?? task.agentId;
  const when = task.state === 'queued' && task.dueAt ? relativeTime(task.dueAt) : relativeTime(task.finishedAt ?? task.startedAt ?? task.createdAt);

  return (
    <div className="group flex min-w-0 items-start gap-1.5 border-b border-line-soft px-2.5 py-2">
      <button
        type="button"
        onClick={() => void actions.openSession(task.id)}
        className="min-w-0 flex-1 text-left"
        title={task.prompt}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={`shrink-0 rounded border px-1 py-0.5 text-[9px] uppercase tracking-wide ${look.chip}`}>
            {look.label}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-ink">{task.title}</span>
        </span>
        <span className="mt-0.5 block truncate text-[10px] text-ink-3">
          {agentName} · {when}
          {task.summary ? ` · ${task.summary}` : ''}
          {task.error ? ` · ${task.error}` : ''}
        </span>
      </button>
      <button
        type="button"
        onClick={() => void (task.state === 'running' || task.state === 'queued' ? actions.cancelTask(task.id) : actions.removeTask(task.id))}
        title={task.state === 'running' || task.state === 'queued' ? 'Stop this task' : 'Remove from the list'}
        className="mt-0.5 shrink-0 rounded p-0.5 text-ink-3 opacity-0 transition group-hover:opacity-100 hover:text-danger"
      >
        {task.state === 'running' || task.state === 'queued' ? <CircleStop size={12} /> : <Trash2 size={12} />}
      </button>
    </div>
  );
}

export function TasksPanel() {
  const state = useAgents();
  const [composing, setComposing] = useState(false);

  const open = state.openTaskId ? state.tasks.find((task) => task.id === state.openTaskId) : null;
  if (state.openTaskId && open) return <Session task={open} onBack={() => void actions.openSession(null)} />;

  const live = state.counts.running + state.counts.queued;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-w-0 shrink-0 items-center gap-1.5 border-b border-line px-2.5 py-1.5">
        <ListTodo size={12} className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-[11px] text-ink-2">
          {live} in flight · {state.counts.done} done
          {state.counts.failed ? ` · ${state.counts.failed} failed` : ''}
        </span>
        {!composing && (
          <button type="button" onClick={() => setComposing(true)} className={`${button} shrink-0`}>
            <Sparkles size={12} />
            New
          </button>
        )}
      </div>

      {state.error && (
        <button
          type="button"
          onClick={() => actions.clearError()}
          className="shrink-0 border-b border-danger/40 bg-danger/10 px-2.5 py-1.5 text-left text-[11px] text-danger"
        >
          {state.error}
        </button>
      )}

      {composing && <Composer onDone={() => setComposing(false)} />}

      {state.lastRoute && (
        <p className="min-w-0 shrink-0 border-b border-line-soft bg-surface-3/50 px-2.5 py-1.5 text-[10px] text-ink-3">
          Routed to <span className="text-ink-2">{state.lastRoute.agentName}</span> — {state.lastRoute.why}
          {state.lastRoute.guessed ? ' (by wording; the model was unreachable)' : ''}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {state.tasks.length === 0 ? (
          <div className="px-2.5 py-4 text-[11px] text-ink-3">
            <p className="flex items-center gap-1.5">
              <Clock size={12} />
              Nothing queued.
            </p>
            <p className="mt-1.5">
              Dispatch an agent, or describe the work and let the main model pick one. Give it a repeat
              interval and it becomes a scheduled task.
            </p>
          </div>
        ) : (
          state.tasks.map((task) => <Row key={task.id} task={task} />)
        )}
      </div>
    </div>
  );
}

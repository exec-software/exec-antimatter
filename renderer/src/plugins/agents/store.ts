import { useEffect, useSyncExternalStore } from 'react';
import type {
  AgentActivity,
  AgentDefinition,
  AgentTask,
  NewAgentTask,
  RoutedTask,
  TaskState,
} from '../../types';

/**
 * Agents and tasks, shared by both of their tool windows.
 *
 * The same reasoning as Snitch's store: the panels are mounted by the shell in different places
 * and may be split, docked, or floating, so there is no ancestor to hang a context on. They are
 * looking at one queue, so they read one store.
 */

const NO_COUNTS: Record<TaskState, number> = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };

export interface AgentsState {
  agents: AgentDefinition[];
  tasks: AgentTask[];
  active: AgentActivity[];
  counts: Record<TaskState, number>;
  busy: boolean;
  /** The task whose session is open, and the carbon behind it. */
  openTaskId: string | null;
  session: { taskId: string; path: string | null; markdown: string | null } | null;
  /** Live text from a running task, so a session can be watched rather than only read. */
  streaming: Record<string, string>;
  lastRoute: RoutedTask | null;
  working: boolean;
  error: string;
}

const EMPTY: AgentsState = {
  agents: [],
  tasks: [],
  active: [],
  counts: NO_COUNTS,
  busy: false,
  openTaskId: null,
  session: null,
  streaming: {},
  lastRoute: null,
  working: false,
  error: '',
};

let state = EMPTY;
let started = false;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());
const set = (patch: Partial<AgentsState>) => {
  state = { ...state, ...patch };
  emit();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const api = () => window.electronAPI.agents;

/** IPC errors arrive wrapped in Electron's own prefix; nobody wants to read that. */
const readable = (error: unknown): string =>
  (error as Error).message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');

async function reload(): Promise<void> {
  try {
    const [agents, tasks, activity] = await Promise.all([api().list(), api().tasks(), api().activity()]);
    set({ agents, tasks, active: activity.active, counts: activity.counts, busy: activity.busy, error: '' });
  } catch (error) {
    set({ error: readable(error) });
  }
}

/** Wraps a mutation so every path clears the flag and refreshes from the main process. */
async function act<T>(work: () => Promise<T>): Promise<T | null> {
  set({ working: true, error: '' });
  try {
    return await work();
  } catch (error) {
    set({ error: readable(error) });
    return null;
  } finally {
    set({ working: false });
    await reload();
  }
}

export const actions = {
  async start(): Promise<void> {
    if (started) return;
    started = true;
    await reload();
    window.electronAPI.onAgentsChanged(() => void reload());
    // Live output goes to whichever session is open; the rest is kept so switching to it shows
    // what has happened so far rather than an empty pane until the next token.
    window.electronAPI.onAgentContent(({ taskId, content }) => {
      set({ streaming: { ...state.streaming, [taskId]: (state.streaming[taskId] ?? '') + content } });
    });
  },

  reload,

  clearError(): void {
    set({ error: '' });
  },

  dispatch: (task: NewAgentTask) => act(() => api().dispatch(task)),

  async route(text: string, workspace?: string | null): Promise<RoutedTask | null> {
    const result = await act(() => api().route(text, workspace));
    set({ lastRoute: result?.routed ?? null });
    return result?.routed ?? null;
  },

  cancelTask: (taskId: string) => act(() => api().cancelTask(taskId)),
  removeTask: (taskId: string) => act(() => api().removeTask(taskId)),
  saveAgent: (definition: AgentDefinition) => act(() => api().save(definition)),
  removeAgent: (id: string) => act(() => api().remove(id)),

  /** Opens a run's transcript. A task with no carbon yet shows whatever has streamed so far. */
  async openSession(taskId: string | null): Promise<void> {
    set({ openTaskId: taskId, session: null });
    if (!taskId) return;
    try {
      const session = await api().session(taskId);
      if (state.openTaskId !== taskId) return;
      set({ session: session ? { taskId, path: session.path, markdown: session.markdown } : null });
    } catch (error) {
      set({ error: readable(error) });
    }
  },
};

/** Everything, for a panel that needs it. Starting the store is idempotent. */
export function useAgents(): AgentsState {
  const snapshot = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    void actions.start();
  }, []);
  return snapshot;
}

/** How many agents are working right now — the number on the stripe. */
export function useActiveCount(): number | null {
  const active = useSyncExternalStore(subscribe, () => state.active);
  useEffect(() => {
    void actions.start();
  }, []);
  return active.length || null;
}

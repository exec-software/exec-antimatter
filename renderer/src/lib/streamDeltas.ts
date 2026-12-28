import type { Thread } from '../types';

export interface StreamDelta {
  id: string;
  /** Null for replies that can arrive after the parent turn (such as a subagent result). */
  threadId: string | null;
  /** Only text owned by the renderer. A paired phone's text comes from main's snapshots. */
  content: string | undefined;
  firstAt: number;
  lastAt: number;
  chunks: number;
  chars: number;
}

/**
 * Publish incoming fragments together. A stream does not need a React commit per token.
 * The deadline is set by the first fragment, so a continuous burst cannot delay it.
 */
export function createStreamDeltas<Timer>(
  publish: (deltas: ReadonlyMap<string, StreamDelta>) => void,
  clock: { set(callback: () => void, delay: number): Timer; clear(timer: Timer): void },
  delay = 80,
) {
  let pending = new Map<string, StreamDelta>();
  let timer: Timer | undefined;

  const stopTimer = () => {
    if (timer !== undefined) clock.clear(timer);
    timer = undefined;
  };

  const flush = (id?: string) => {
    if (id !== undefined) {
      const delta = pending.get(id);
      if (!delta) return;
      pending.delete(id);
      if (!pending.size) stopTimer();
      publish(new Map([[id, delta]]));
    } else if (pending.size) {
      stopTimer();
      const ready = pending;
      pending = new Map();
      publish(ready);
    }
  };

  return {
    append(id: string, content: string, at: number, threadId: string | null, remote: boolean) {
      const current = pending.get(id);
      pending.set(id, {
        id,
        threadId: threadId ?? current?.threadId ?? null,
        content: remote ? current?.content : (current?.content ?? '') + content,
        firstAt: current?.firstAt ?? at,
        lastAt: at,
        chunks: (current?.chunks ?? 0) + 1,
        chars: (current?.chars ?? 0) + content.length,
      });
      if (timer === undefined) timer = clock.set(flush, delay);
    },
    read: () => pending as ReadonlyMap<string, StreamDelta>,
    flush,
    cancel() {
      stopTimer();
      pending.clear();
    },
  };
}

/** Touch only the conversations receiving text, leaving other message arrays intact. */
export function appendThreadDeltas(threads: Thread[], deltas: ReadonlyMap<string, StreamDelta>): Thread[] {
  if (!deltas.size) return threads;
  const destinations = new Map<string, StreamDelta[]>();
  const detached: StreamDelta[] = [];
  for (const delta of deltas.values()) {
    if (delta.content === undefined) continue;
    if (!delta.threadId) detached.push(delta);
    else {
      const entries = destinations.get(delta.threadId);
      if (entries) entries.push(delta);
      else destinations.set(delta.threadId, [delta]);
    }
  }
  if (!destinations.size && !detached.length) return threads;

  let changed = false;
  const next = threads.map((thread) => {
    const addressed = destinations.get(thread.id);
    if (!addressed && !detached.length) return thread;
    let updated: typeof thread.messages | undefined;
    for (const delta of (addressed ? addressed.concat(detached) : detached)) {
      // For current turns the reply is normally last. Late subagent text can target an older one.
      let index = thread.messages.length - 1;
      while (index >= 0 && (thread.messages[index].id !== delta.id || thread.messages[index].role !== 'assistant')) index--;
      if (index === -1 || delta.content === undefined) continue;
      const message = thread.messages[index];
      updated ??= thread.messages.slice();
      updated[index] = {
        ...message,
        content: message.content + delta.content,
        meta: message.meta && {
          ...message.meta,
          firstTokenAt: message.meta.firstTokenAt ?? delta.firstAt,
          chunks: (message.meta.chunks ?? 0) + delta.chunks,
        },
      };
    }
    if (!updated) return thread;
    changed = true;
    return { ...thread, messages: updated };
  });
  return changed ? next : threads;
}

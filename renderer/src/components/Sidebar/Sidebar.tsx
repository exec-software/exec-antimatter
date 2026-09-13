import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Folder, MessageSquare, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import type { PinnedConversation, Project, Thread, Draft } from '../../types';

interface Props {
  threads: Thread[];
  projects: Project[];
  pinned: PinnedConversation[];
  activeProjectId: string;
  activeThreadId: string | null;
  search: string;
  onSelectThread: (id: string) => void;
  onSelectProject: (id: string) => void;
  onOpenPinned: (entry: PinnedConversation) => void;
  onUnpin: (id: string) => void;
  /** Asks to delete; the confirmation belongs to the shell, not to this row. */
  onDeleteThread: (id: string) => void;
  onRenameThread: (id: string, title: string) => void;
  /** Unsent text, by thread. A conversation holding one is not an empty conversation. */
  drafts: Record<string, Draft>;
}

const formatTime = (timestamp: number) =>
  new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * The line under a conversation's title.
 *
 * An unsent draft wins over the last message, because it is the thing you left unfinished and
 * the reason you are coming back — and a conversation that is nothing *but* a draft used to read
 * as "Empty thread", which is how you lose one.
 */
const preview = (thread: Thread, draft?: Draft) => {
  if (draft?.text.trim()) return { text: draft.text.trim(), draft: true };

  const last = thread.messages[thread.messages.length - 1];
  if (!last) return { text: 'Empty thread', draft: false };
  return { text: `${last.role === 'user' ? 'You' : 'Antimatter'}: ${last.content || '…'}`, draft: false };
};

const rowClass = (isActive: boolean) =>
  `flex w-full items-start gap-2 rounded-md border-l-2 px-2.5 py-2 text-left transition ${
    isActive ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-surface-3/60'
  }`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <p className="mb-1.5 px-0.5 text-[11px] font-medium uppercase tracking-wide text-ink-3">{title}</p>
      <div className="grid grid-cols-1 gap-0.5">{children}</div>
    </section>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-2.5 py-1.5 text-xs text-ink-3">{children}</p>;
}

/** The title, in place, selected so typing replaces it. Enter keeps, Escape and blur discard. */
function RenameRow({
  title,
  onCommit,
  onCancel,
}: {
  title: string;
  onCommit: (next: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(title);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  return (
    <input
      ref={input}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onCommit(value);
        if (event.key === 'Escape') onCancel();
      }}
      onBlur={() => onCancel()}
      aria-label="Conversation name"
      className="w-full rounded-md border border-primary/60 bg-surface-3 px-2.5 py-2 text-[13px] font-medium text-ink focus:outline-none"
    />
  );
}

export default function Sidebar({
  threads,
  projects,
  pinned,
  activeProjectId,
  activeThreadId,
  search,
  onSelectThread,
  onSelectProject,
  onOpenPinned,
  onUnpin,
  onDeleteThread,
  onRenameThread,
  drafts,
}: Props) {
  /** The row being renamed in place, if any. */
  const [editing, setEditing] = useState<string | null>(null);
  const query = search.trim().toLowerCase();
  const matches = (text: string) => !query || text.toLowerCase().includes(query);
  const threadsById = new Map(threads.map((thread) => [thread.id, thread]));

  const recentThreads = threads
    .filter((thread) => thread.projectId === activeProjectId)
    .filter((thread) => matches(`${thread.title} ${thread.messages[thread.messages.length - 1]?.content ?? ''}`))
    .sort((a, b) => b.createdAt - a.createdAt);

  const pinnedEntries = pinned.flatMap((entry) => {
    const thread = threadsById.get(entry.threadId);
    if (!thread || thread.projectId !== activeProjectId || !matches(`${thread.title} ${entry.snippet}`)) return [];
    return [{ entry, thread }];
  });

  return (
    <div className="flex flex-col gap-4 p-3">
      <Section title="Pinned">
        {pinnedEntries.length === 0 ? (
          <EmptyRow>No pinned conversations yet.</EmptyRow>
        ) : (
          pinnedEntries.map(({ entry, thread }) => (
            <div key={entry.id} className="relative">
              <button onClick={() => onOpenPinned(entry)} className={`${rowClass(thread.id === activeThreadId)} pr-8`}>
                <Pin size={14} className="mt-0.5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">{thread.title}</span>
                  <span className="block truncate text-[11px] text-ink-3">
                    {entry.sourceName} · {entry.snippet}
                  </span>
                </span>
              </button>
              <button
                onClick={() => onUnpin(entry.id)}
                aria-label="Unpin conversation"
                title="Unpin conversation"
                className="absolute right-1.5 top-2 rounded p-1 text-ink-3 transition hover:bg-surface-3 hover:text-ink"
              >
                <PinOff size={12} />
              </button>
            </div>
          ))
        )}
      </Section>

      <Section title="Projects">
        {projects.map((project) => {
          const isActive = project.id === activeProjectId;
          const count = threads.filter((thread) => thread.projectId === project.id).length;
          return (
            <button key={project.id} onClick={() => onSelectProject(project.id)} className={rowClass(isActive)}>
              <Folder size={14} className={`mt-0.5 shrink-0 ${isActive ? 'text-primary' : 'text-ink-3'}`} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className={`min-w-0 truncate text-[13px] font-medium ${isActive ? 'text-ink' : 'text-ink-2'}`}>
                    {project.name}
                  </span>
                  <span className="shrink-0 rounded-full border border-line bg-surface-3 px-1.5 text-[10px] leading-4 text-ink-3">
                    {count}
                  </span>
                </span>
                <span className="block truncate text-[11px] text-ink-3">{project.description}</span>
              </span>
            </button>
          );
        })}
      </Section>

      <Section title="Recent">
        {recentThreads.length === 0 ? (
          <EmptyRow>{query ? 'No matching conversations.' : 'No recent conversations yet.'}</EmptyRow>
        ) : (
          recentThreads.map((thread) => {
            const isActive = thread.id === activeThreadId;
            return (
              // The delete control is a sibling rather than a child: a button inside a button is
              // invalid, and a click on it must not also open the conversation.
              <div key={thread.id} className="group relative">
                {editing === thread.id ? (
                  <RenameRow
                    title={thread.title}
                    onCommit={(next) => {
                      setEditing(null);
                      if (next.trim() && next.trim() !== thread.title) onRenameThread(thread.id, next.trim());
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <>
                    <button
                      onClick={() => onSelectThread(thread.id)}
                      // Double-click and right-click both rename: one is the habit from file
                      // managers, the other from every list that has ever had a context menu.
                      onDoubleClick={() => setEditing(thread.id)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setEditing(thread.id);
                      }}
                      className={`${rowClass(isActive)} pr-14`}
                    >
                      <MessageSquare size={14} className={`mt-0.5 shrink-0 ${isActive ? 'text-primary' : 'text-ink-3'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className={`min-w-0 truncate text-[13px] font-medium ${isActive ? 'text-ink' : 'text-ink-2'}`}>
                            {thread.title}
                          </span>
                          <span className="shrink-0 text-[10px] text-ink-3">{formatTime(thread.createdAt)}</span>
                        </span>
                        {(() => {
                          const line = preview(thread, drafts[thread.id]);
                          return (
                            <span className="block truncate text-[11px] text-ink-3">
                              {line.draft && <span className="text-primary">Draft · </span>}
                              {line.text}
                            </span>
                          );
                        })()}
                      </span>
                    </button>
                    <div className="absolute right-1.5 top-2 flex items-center gap-0.5 opacity-0 transition focus-within:opacity-100 group-hover:opacity-100">
                      <button
                        onClick={() => setEditing(thread.id)}
                        aria-label={`Rename ${thread.title}`}
                        title="Rename conversation"
                        className="rounded p-1 text-ink-3 transition hover:bg-surface-3 hover:text-ink"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        onClick={() => onDeleteThread(thread.id)}
                        aria-label={`Delete ${thread.title}`}
                        title="Delete conversation"
                        className="rounded p-1 text-ink-3 transition hover:bg-surface-3 hover:text-danger"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </Section>
    </div>
  );
}

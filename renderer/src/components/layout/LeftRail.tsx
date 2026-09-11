import { Bot, Brain, MessagesSquare, Plus, Search, Wrench } from 'lucide-react';
import type { Thread } from '../../types';
import Sidebar from '../Sidebar/Sidebar';

interface Props {
  threads: Thread[];
  activeThreadId: string | null;
  onSelectThread: (id: string) => void;
  onNewThread: () => void;
}

const navItems = [
  { label: 'Chats', icon: MessagesSquare, active: true },
  { label: 'Agents', icon: Bot, active: false },
  { label: 'Memory', icon: Brain, active: false },
  { label: 'Tools', icon: Wrench, active: false },
];

export function LeftRail({ threads, activeThreadId, onSelectThread, onNewThread }: Props) {
  return (
    <aside className="flex w-72 flex-col border-r border-line bg-surface-2">
      <div className="border-b border-line p-3">
        <button
          onClick={onNewThread}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-semibold text-surface-0 transition hover:bg-primary-strong"
        >
          <Plus size={15} strokeWidth={2.5} />
          New chat
        </button>
      </div>

      <nav className="border-b border-line p-3">
        <p className="mb-2 px-0.5 text-[11px] font-medium uppercase tracking-wide text-ink-3">Workspace</p>
        <div className="grid gap-0.5 text-xs">
          {navItems.map(({ label, icon: Icon, active }) => (
            <button
              key={label}
              className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left transition ${
                active ? 'bg-surface-3 text-ink' : 'text-ink-2 hover:bg-surface-3/60 hover:text-ink'
              }`}
            >
              <Icon size={14} className={active ? 'text-primary' : 'text-ink-3'} />
              {label}
            </button>
          ))}
        </div>

        <div className="relative mt-3">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            type="text"
            placeholder="Search conversations"
            className="w-full rounded-md border border-line bg-surface-3 py-2 pl-8 pr-2 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
          />
        </div>
      </nav>

      <Sidebar threads={threads} activeThreadId={activeThreadId} onSelect={onSelectThread} />
    </aside>
  );
}

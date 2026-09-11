import { MessageSquare } from 'lucide-react';
import type { Thread } from '../../types';

interface Props {
  threads: Thread[];
  activeThreadId: string | null;
  onSelect: (id: string) => void;
}

export default function Sidebar({ threads, activeThreadId, onSelect }: Props) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {threads.length === 0 ? (
          <p className="px-2 py-1 text-xs text-ink-3">No conversations yet</p>
        ) : (
          threads.map((t) => {
            const isActive = activeThreadId === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onSelect(t.id)}
                className={`flex w-full items-center gap-2 truncate rounded-md border-l-2 px-2.5 py-2 text-left text-sm transition ${
                  isActive
                    ? 'border-primary bg-primary/10 text-ink'
                    : 'border-transparent text-ink-2 hover:bg-surface-3 hover:text-ink'
                }`}
              >
                <MessageSquare size={14} className={isActive ? 'text-primary' : 'text-ink-3'} />
                <span className="truncate">{t.title}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

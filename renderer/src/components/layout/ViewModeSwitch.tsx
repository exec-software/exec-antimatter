import { Code, MessagesSquare, Rows3, Sheet, type LucideIcon } from 'lucide-react';
import type { ViewMode } from '../../types';

interface Props {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

const MODES: { id: ViewMode; label: string; title: string; icon: LucideIcon }[] = [
  { id: 'transcript', label: 'Transcript', title: 'Transcript: the conversation as chat bubbles', icon: MessagesSquare },
  { id: 'atlas', label: 'Atlas', title: 'Atlas: structured full-width cards', icon: Rows3 },
  { id: 'research', label: 'Research', title: 'Research: per-turn telemetry grid; sort, compare, copy to Excel', icon: Sheet },
  { id: 'code', label: 'Code', title: 'Code: every code block in the conversation', icon: Code },
];

export function ViewModeSwitch({ value, onChange }: Props) {
  return (
    <div role="radiogroup" aria-label="Chat view" className="ml-auto flex items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5">
      {MODES.map(({ id, label, title, icon: Icon }) => {
        const active = id === value;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            title={title}
            onClick={() => onChange(id)}
            className={`flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium transition ${
              active ? 'bg-surface-3 text-ink' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <Icon size={13} className={active ? 'text-primary' : undefined} />
            <span className="hidden lg:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

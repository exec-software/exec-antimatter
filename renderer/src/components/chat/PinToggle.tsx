import { Pin } from 'lucide-react';

interface Props {
  isPinned: boolean;
  onToggle: () => void;
}

export function PinToggle({ isPinned, onToggle }: Props) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isPinned}
      title={isPinned ? 'Unpin conversation' : 'Pin conversation'}
      className={`flex items-center gap-1 text-[11px] transition ${
        isPinned ? 'text-primary hover:text-primary-strong' : 'text-ink-3 hover:text-ink'
      }`}
    >
      <Pin size={12} />
      {isPinned ? 'Pinned' : 'Pin'}
    </button>
  );
}

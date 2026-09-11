import { Plug } from 'lucide-react';
import type { ProviderConfig } from '../../types';

interface Props {
  providers: ProviderConfig[];
  activeProviderId?: string;
  onSelect: (id: string) => void;
}

export function ProviderSelector({ providers, activeProviderId, onSelect }: Props) {
  if (providers.length === 0) {
    return <div className="p-2 text-xs text-ink-3">No providers configured</div>;
  }

  return (
    <div className="relative">
      <Plug size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
      <select
        value={activeProviderId || ''}
        onChange={(e) => onSelect(e.target.value)}
        className="w-full appearance-none rounded-md border border-line bg-surface-3 py-2 pl-8 pr-2 text-xs text-ink focus:border-primary/60 focus:outline-none"
      >
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name || p.id}
          </option>
        ))}
      </select>
    </div>
  );
}

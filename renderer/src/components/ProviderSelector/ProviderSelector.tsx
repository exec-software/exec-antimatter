import type { ProviderConfig } from '../../types';

interface Props {
  providers: ProviderConfig[];
  activeProviderId?: string;
  onSelect: (id: string) => void;
}

export function ProviderSelector({ providers, activeProviderId, onSelect }: Props) {
  if (providers.length === 0) {
    return <div className="text-xs text-gray-500 p-2">No providers configured</div>;
  }

  return (
    <select
      value={activeProviderId || ''}
      onChange={e => onSelect(e.target.value)}
      className="w-full bg-[#2a2a2a] border border-gray-700 rounded px-2 py-1 text-xs"
    >
      {providers.map(p => (
        <option key={p.id} value={p.id}>
          {p.name || p.id}
        </option>
      ))}
    </select>
  );
}

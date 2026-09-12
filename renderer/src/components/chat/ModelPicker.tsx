import { ChevronDown, Cpu } from 'lucide-react';
import type { ProviderConfig } from '../../types';

interface Props {
  providers: ProviderConfig[];
  providerId: string;
  modelId: string;
  onSelect: (providerId: string, modelId: string) => void;
}

// Each option carries both ids, so one list can span every source.
const optionValue = (providerId: string, modelId: string) => JSON.stringify([providerId, modelId]);

export function ModelPicker({ providers, providerId, modelId, onSelect }: Props) {
  const sources = providers.filter((provider) => provider.models.length > 0);
  const source = sources.find((candidate) => candidate.id === providerId);
  const model = source?.models.find((candidate) => candidate.id === modelId);
  // Only shown where the source actually reported it; a guess does not belong in a picker.
  const window_ = (tokens?: number) => (tokens ? `  ·  ${Math.round(tokens / 1000)}k ctx` : '');

  return (
    <label
      title={source && model ? `${source.name} · ${model.name}` : 'No model available'}
      className="relative flex h-8 min-w-0 max-w-[220px] items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink-2 transition focus-within:bg-surface-2 hover:bg-surface-2 hover:text-ink has-[:disabled]:opacity-50"
    >
      <Cpu size={14} className="shrink-0 text-ink-3" />
      <span className="truncate">{model?.name ?? 'No model'}</span>
      <ChevronDown size={13} className="shrink-0 text-ink-3" />
      <select
        aria-label="Model"
        value={optionValue(providerId, modelId)}
        disabled={sources.length === 0}
        onChange={(event) => {
          const [nextProviderId, nextModelId] = JSON.parse(event.target.value) as [string, string];
          onSelect(nextProviderId, nextModelId);
        }}
        className="absolute inset-0 w-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
      >
        {sources.length === 0 && <option value={optionValue(providerId, modelId)}>No model</option>}
        {sources.map((candidate) => (
          <optgroup key={candidate.id} label={candidate.name}>
            {candidate.models.map((option) => (
              <option key={option.id} value={optionValue(candidate.id, option.id)}>
                {option.name}
                {window_(option.contextWindow)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

import { ChevronDown, Cpu } from 'lucide-react';
import { isBundledCpuSource, sourcePickerLabel } from '../../lib/inferenceUx';
import type { ProviderConfig } from '../../types';

interface Props {
  providers: ProviderConfig[];
  providerId: string;
  modelId: string;
  disabled?: boolean;
  onSelect: (providerId: string, modelId: string) => void;
}

// Each option carries both ids, so one list can span every source.
const optionValue = (providerId: string, modelId: string) => JSON.stringify([providerId, modelId]);

export function ModelPicker({ providers, providerId, modelId, disabled = false, onSelect }: Props) {
  const sources = providers.filter((provider) => provider.models.length > 0);
  const source = sources.find((candidate) => candidate.id === providerId);
  const model = source?.models.find((candidate) => candidate.id === modelId);
  const bundledCpu = source ? isBundledCpuSource(source) : false;
  // Only shown where the source actually reported it; a guess does not belong in a picker.
  const window_ = (tokens?: number) => (tokens ? `  ·  ${Math.round(tokens / 1000)}k ctx` : '');

  return (
    <label
      title={
        source && model
          ? bundledCpu
            ? `${source.name} · ${model.name} · bundled CPU inference can take minutes to produce output`
            : `${source.name} · ${model.name}`
          : 'No model available'
      }
      className="relative flex h-8 min-w-0 max-w-[260px] items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink-2 transition focus-within:bg-surface-2 hover:bg-surface-2 hover:text-ink has-[:disabled]:opacity-50"
    >
      <Cpu size={14} className="shrink-0 text-ink-3" />
      <span className="truncate">{model?.name ?? 'No model'}</span>
      {bundledCpu && (
        <span aria-hidden="true" className="shrink-0 text-[10px] font-medium text-primary">
          CPU · slow
        </span>
      )}
      <ChevronDown size={13} className="shrink-0 text-ink-3" />
      <select
        aria-label={bundledCpu ? 'Model — bundled CPU source, slow' : 'Model'}
        value={optionValue(providerId, modelId)}
        disabled={disabled || sources.length === 0}
        onChange={(event) => {
          const [nextProviderId, nextModelId] = JSON.parse(event.target.value) as [string, string];
          onSelect(nextProviderId, nextModelId);
        }}
        className="absolute inset-0 w-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
      >
        {sources.length === 0 && <option value={optionValue(providerId, modelId)}>No model</option>}
        {sources.map((candidate) => (
          <optgroup key={candidate.id} label={sourcePickerLabel(candidate)}>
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

import { useState } from 'react';
import { ChevronDown, ChevronRight, Image, SlidersHorizontal } from 'lucide-react';
import { sourceDeployment, type ModelDeployment } from '../../../../src/api/modelDeployment';
import { Z_IMAGE_MODEL, type ImageGenerationProfile } from '../../../../src/api/imageGeneration';
import type { ProviderConfig } from '../../types';
import { deploymentLabel } from './modelCatalog';

export function imageModelEntry(profile: ImageGenerationProfile | undefined, providers: ProviderConfig[], category: ModelDeployment | 'all', query: string) {
  if (!profile) { return null; }
  const source = providers.find((source) => source.id === profile.sourceId);
  const deployment = source ? sourceDeployment(source) : profile.adapter === 'openai' ? 'provider' : 'local';
  const name = profile.model === Z_IMAGE_MODEL ? 'Z-Image Turbo' : profile.model;
  const needle = query.trim().toLowerCase();
  if (category !== 'all' && deployment !== category) { return null; }
  if (needle && !`${name} ${profile.model} image ${source?.name ?? ''}`.toLowerCase().includes(needle)) { return null; }
  return { name, deployment, source, profile };
}

export function ImageModelRow({ entry, selected, onSelect }: {
  entry: NonNullable<ReturnType<typeof imageModelEntry>>; selected: boolean; onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <div role="tree" aria-label="Image models" className="mt-1 text-xs">
    <div role="treeitem" aria-expanded={open} aria-label={`${entry.name} image model`} data-image-root={entry.profile.model}>
      <button type="button" aria-label={`Open ${entry.name} image model`} onClick={() => setOpen(!open)} className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-surface-2 ${selected ? 'text-ink' : 'text-ink-2'}`}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<Image size={14} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate">{entry.name}</span><span className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[9px] text-ink-3">{deploymentLabel(entry.deployment)}</span>
      </button>
      {open && <div role="group" className="ml-5 border-l border-line pl-2">
        <button type="button" role="treeitem" aria-label={`${entry.name} Default image profile`} aria-selected={selected} onClick={onSelect} className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left ${selected ? 'bg-accent/10 text-accent' : 'text-ink-2 hover:bg-surface-2'}`}>
          <SlidersHorizontal size={12} /><span className="flex-1">Default</span><span className="text-[9px] text-ink-3">Image</span>
        </button>
      </div>}
    </div>
  </div>;
}

import { useState } from 'react';
import { AudioLines, ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { sourceDeployment, type ModelDeployment } from '../../../../src/api/modelDeployment';
import { AUDIO_GENERATION_KINDS, AUDIO_GENERATION_LABELS, type AudioGenerationKind, type AudioGenerationState } from '../../../../src/api/audioGeneration';
import type { ProviderConfig } from '../../types';
import { deploymentLabel } from './modelCatalog';

const names: Record<string, string> = {
  'ACE-Step/acestep-v15-xl-turbo-diffusers': 'ACE-Step 1.5 XL Turbo',
  'OpenMOSS-Team/MOSS-SoundEffect-v2.0': 'MOSS SoundEffect 2.0',
  'hexgrad/Kokoro-82M': 'Kokoro 82M',
};

export function audioModelEntries(profiles: AudioGenerationState['profiles'] | undefined, providers: ProviderConfig[], category: ModelDeployment | 'all', query: string) {
  if (!profiles) { return []; }
  const needle = query.trim().toLowerCase();
  const matches = AUDIO_GENERATION_KINDS.flatMap((kind) => {
    const profile = profiles[kind];
    const source = providers.find((entry) => entry.id === profile.sourceId);
    const deployment = source ? sourceDeployment(source) : 'local';
    const name = names[profile.model] ?? profile.model;
    if (category !== 'all' && deployment !== category) { return []; }
    if (needle && !`${name} ${profile.model} audio ${AUDIO_GENERATION_LABELS[kind]} ${source?.name ?? ''}`.toLowerCase().includes(needle)) { return []; }
    return [{ profile, source, deployment, name }];
  });
  return [...new Set(matches.map((entry) => entry.profile.model))].map((model) => {
    const profiles = matches.filter((entry) => entry.profile.model === model);
    return { model, name: profiles[0].name, deployments: [...new Set(profiles.map((entry) => entry.deployment))], profiles };
  });
}

function AudioModelRow({ entry, selectedKind, onSelect }: {
  entry: ReturnType<typeof audioModelEntries>[number]; selectedKind: AudioGenerationKind | null; onSelect(kind: AudioGenerationKind): void;
}) {
  const [open, setOpen] = useState(false);
  return <div role="treeitem" aria-expanded={open} aria-label={`${entry.name} audio model`} data-audio-root={entry.model}>
    <button type="button" aria-label={`Open ${entry.name} audio model`} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-ink-2 hover:bg-surface-2">
      {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}<AudioLines size={14} className="shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate">{entry.name}</span>{entry.deployments.map((deployment) => <span key={deployment} className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[9px] text-ink-3">{deploymentLabel(deployment)}</span>)}
    </button>
    {open && <div role="group" className="ml-5 border-l border-line pl-2">{entry.profiles.map(({ profile }) => <button key={profile.kind} type="button" role="treeitem" aria-label={`${entry.name} Default ${AUDIO_GENERATION_LABELS[profile.kind].toLowerCase()} profile`} aria-selected={selectedKind === profile.kind} onClick={() => onSelect(profile.kind)} className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left ${selectedKind === profile.kind ? 'bg-accent/10 text-accent' : 'text-ink-2 hover:bg-surface-2'}`}>
      <SlidersHorizontal size={12} /><span className="flex-1">Default</span><span className="text-[9px] text-ink-3">{AUDIO_GENERATION_LABELS[profile.kind]}</span>
    </button>)}</div>}
  </div>;
}

export function AudioModelRows({ entries, selectedKind, onSelect }: {
  entries: ReturnType<typeof audioModelEntries>; selectedKind: AudioGenerationKind | null; onSelect(kind: AudioGenerationKind): void;
}) {
  if (!entries.length) { return null; }
  return <div role="tree" aria-label="Audio models" className="mt-1 text-xs">{entries.map((entry) => <AudioModelRow key={entry.model} entry={entry} selectedKind={selectedKind} onSelect={onSelect} />)}</div>;
}

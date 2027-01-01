import { useEffect, useState } from 'react';
import { Boxes, ChevronDown, ChevronRight, Clapperboard, GripVertical, Pencil, Star } from 'lucide-react';
import type { Model, ProviderConfig } from '../../types';
import type { ModelDeployment } from '../../../../src/api/modelDeployment';
import { catalogEntryDeployments, catalogProfileDeployment, deploymentLabel, entryKey, groupModels,
  modelProfiles, profileRoute, profileTitle, profileVariant, type CatalogRecord } from './modelCatalog';
import type { MediaCatalogEntry } from './mediaModelCatalog';

export interface TreeEntry { source: ProviderConfig; model: Model }
export interface TreeSelection {
  sourceId: string;
  modelId: string;
  profileId?: string;
  /** Older callers may still identify the saved prompt profile by its workload id. */
  workloadId?: string;
}
interface Props {
  entries: TreeEntry[];
  selection: TreeSelection | null;
  onSelect(selection: TreeSelection): void;
  current: { providerId: string; modelId: string; workloadId?: string };
  resident: Set<string>;
  onRename?(sourceId: string, modelId: string, name: string): void;
  onReorder?(key: string, before: string | null): void;
  records?: Record<string, CatalogRecord>;
  onLoad?(entry: TreeEntry, refresh?: boolean): void;
  category?: ModelDeployment | 'all';
  search?: string;
  media?: MediaCatalogEntry[];
  selectedMediaId?: string | null;
  onSelectMedia?(id: string): void;
}
export function ModelTree({ entries, selection, onSelect, current, resident, onRename, onReorder, records = {}, onLoad, category = 'all', search = '', media = [], selectedMediaId, onSelectMedia }: Props) {
  const groups = groupModels(entries);
  const selectedGroup = groups.find((group) => group.entries.some((entry) => entry.source.id === selection?.sourceId && entry.model.id === selection.modelId));
  const [expanded, setExpanded] = useState(() => new Set(selectedGroup ? [selectedGroup.id] : []));
  const [collapsedSearch, setCollapsedSearch] = useState<Set<string>>(new Set());
  const searching = !!search.trim();
  useEffect(() => setCollapsedSearch(new Set()), [search]);
  const isOpen = (id: string) => searching ? !collapsedSearch.has(id) : expanded.has(id);
  const [renaming, setRenaming] = useState<{ key: string; value: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropBefore, setDropBefore] = useState<string | null>(null);
  useEffect(() => { if (selectedGroup) setExpanded((previous) => previous.has(selectedGroup.id) ? previous : new Set(previous).add(selectedGroup.id)); }, [selectedGroup?.id]);
  useEffect(() => { if (selectedMediaId) setExpanded((previous) => new Set(previous).add(selectedMediaId)); }, [selectedMediaId]);
  useEffect(() => {
    for (const group of groups) if (isOpen(group.id)) {
      for (const entry of group.entries) if (!records[entryKey(entry)]) onLoad?.(entry);
    }
  }, [entries, expanded, records, onLoad, searching, collapsedSearch]);
  const toggle = (id: string) => setExpanded((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const commit = (sourceId: string, modelId: string) => {
    if (renaming?.value.trim()) onRename?.(sourceId, modelId, renaming.value.trim());
    setRenaming(null);
  };
  if (!groups.length && !media.length) return <p className="px-3 py-6 text-center text-xs text-ink-3">No models match. Clear the search, or connect a source under Manage connections.</p>;
  return <ul role="tree" aria-label="Model Library" className="space-y-1">
    {groups.map((group) => {
      const primary = group.entries[0];
      const key = entryKey(primary);
      const open = isOpen(group.id);
      const openGroup = () => {
        if (searching) setCollapsedSearch((previous) => { const next = new Set(previous); next.delete(group.id); return next; });
        else setExpanded((previous) => new Set(previous).add(group.id));
        const target = group.entries.find(({source,model}) => source.id === current.providerId && model.id === current.modelId) ?? primary;
        onSelect({ sourceId: target.source.id, modelId: target.model.id });
      };
      const routes = [...new Set(group.entries.map(profileRoute))];
      const selected = selectedGroup?.id === group.id && !selection?.profileId && !selection?.workloadId;
      const inChat = group.entries.some(({ source, model }) => source.id === current.providerId && model.id === current.modelId);
      const loaded = group.entries.some((entry) => resident.has(entryKey(entry)));
      const categories = [...new Set(group.entries.flatMap((entry) => catalogEntryDeployments(entry, records[entryKey(entry)])))];
      return <li key={group.id} role="treeitem" aria-expanded={open} aria-selected={selected} data-model-root={group.id}
        draggable={!!onReorder && renaming?.key !== key}
        onDragStart={(event) => { setDragging(key); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', key); }}
        onDragEnd={() => { setDragging(null); setDropBefore(null); }}
        onDragOver={(event) => { if (onReorder && dragging && dragging !== key) { event.preventDefault(); setDropBefore(key); } }}
        onDrop={(event) => { if (!onReorder || !dragging) return; event.preventDefault(); if (dragging !== key) onReorder(dragging, key); setDragging(null); setDropBefore(null); }}
        className={dropBefore === key && dragging !== key ? 'border-t-2 border-accent' : undefined}>
        <div className={`group flex items-center gap-1 rounded-md px-1.5 py-2 ${selected ? 'bg-accent/15' : 'hover:bg-surface-2'} ${dragging === key ? 'opacity-40' : ''}`}>
          {onReorder && <GripVertical size={12} className="shrink-0 cursor-grab text-ink-3 opacity-0 group-hover:opacity-100" />}
          <button type="button" onClick={() => {
            if (!searching) return toggle(group.id);
            setCollapsedSearch((previous) => { const next = new Set(previous); if (open) next.add(group.id); else next.delete(group.id); return next; });
          }} aria-label={`${open ? 'Collapse' : 'Expand'} ${group.name}`} className="shrink-0 rounded p-0.5 text-ink-3 hover:text-ink">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
          {renaming?.key === key ? <input autoFocus aria-label={`Rename ${group.name}`} className="min-w-0 flex-1 rounded border border-primary bg-surface px-2 py-1 text-xs"
            value={renaming.value} onChange={(event) => setRenaming({ key, value: event.target.value })}
            onKeyDown={(event) => { if (event.key === 'Enter') commit(primary.source.id, primary.model.id); if (event.key === 'Escape') setRenaming(null); }}
            onBlur={() => commit(primary.source.id, primary.model.id)} /> : <button type="button" onClick={openGroup}
              className="flex min-w-0 flex-1 items-start gap-2 text-left" aria-label={`Open ${group.name}`}>
            <Boxes size={14} className="mt-0.5 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-ink" title={primary.model.id}>{group.name}</span>
              <span className="mt-1 flex flex-wrap gap-1">{categories.map((category) => <span key={category} className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[9px] text-ink-2">{deploymentLabel(category)}</span>)}
                {loaded && <span className="rounded-full bg-success/15 px-1.5 py-0.5 text-[9px] text-success">loaded</span>}
                {inChat && <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] text-accent">in this chat</span>}
              </span>
              {!open && <span className="mt-0.5 block truncate text-[10px] text-ink-3" title={routes.join(' / ')}>{routes.join(' / ')}</span>}
            </span>
          </button>}
          {onRename && !renaming && <button type="button" aria-label={`Rename ${group.name}`} onClick={() => setRenaming({ key, value: group.name })} className="shrink-0 rounded p-1 text-ink-3 opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100"><Pencil size={11} /></button>}
        </div>
        {open && <ul role="group" className="ml-6 border-l border-line pl-2">
          {group.entries.flatMap((entry) => {
            const record = records[entryKey(entry)];
            if (!record || record.state === 'loading') return <li key={entryKey(entry)} className="px-2 py-2 text-[11px] text-ink-3">Reading profiles…</li>;
            if (record.state === 'error') return <li key={entryKey(entry)} className="px-2 py-2 text-[11px] text-danger">{record.error}<button type="button" className="ml-2 underline" onClick={() => onLoad?.(entry, true)}>Retry</button></li>;
            return modelProfiles(entry, record.value).filter((profile) => category === 'all' || catalogProfileDeployment(profile) === category).map((profile) => {
              const picked = selection?.sourceId === entry.source.id && selection.modelId === entry.model.id && (selection.profileId === profile.id || !!selection.workloadId && selection.workloadId === profile.workload?.id);
              const active = entry.source.id === current.providerId && entry.model.id === current.modelId && (current.workloadId ? profile.workload?.id === current.workloadId : profile.isDefault);
              const name = profileTitle(profile);
              const detail = [name !== profileRoute(entry) && profileRoute(entry), profileVariant(entry)].filter(Boolean).join(' · ');
              return <li key={`${entryKey(entry)}:${profile.id}`} role="treeitem" aria-selected={picked}>
                <button type="button" aria-label={`Profile ${name} on ${entry.source.name}`} title={`${entry.source.name} · ${entry.model.id}`} onClick={() => onSelect({ sourceId: entry.source.id, modelId: entry.model.id, profileId: profile.id })}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left ${picked ? 'bg-accent/15' : 'hover:bg-surface-2'}`}>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${active ? 'bg-accent' : 'bg-ink-3/40'}`} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-xs text-ink">{name}</span>{detail && <span className="block truncate text-[10px] text-ink-3">{detail}</span>}</span>
                  {profile.isDefault && <Star size={10} className="shrink-0 text-ink-3" aria-label="Default profile" />}
                  <span className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[9px] text-ink-3">{deploymentLabel(catalogProfileDeployment(profile))}</span>
                </button>
              </li>;
            });
          })}
        </ul>}
      </li>;
    })}
    {media.map((entry) => {
      const { spec } = entry.view;
      const open = expanded.has(entry.id);
      const picked = selectedMediaId === entry.id;
      return <li key={entry.id} role="treeitem" aria-expanded={open} aria-selected={false} data-model-root={entry.id}>
        <div className="flex items-center gap-1 rounded-md px-1.5 py-2 hover:bg-surface-2">
          <button type="button" onClick={() => toggle(entry.id)} aria-label={`${open ? 'Collapse' : 'Expand'} ${spec.name}`} className="shrink-0 rounded p-0.5 text-ink-3 hover:text-ink">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
          <button type="button" onClick={() => onSelectMedia?.(entry.id)} aria-label={`Open ${spec.name}`} className="flex min-w-0 flex-1 items-start gap-2 text-left">
            <Clapperboard size={14} className="mt-0.5 shrink-0 text-accent" />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm text-ink">{spec.name}</span>
              <span className="mt-1 flex flex-wrap gap-1">{[deploymentLabel(entry.deployment), 'Video'].map((label) => <span key={label} className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[9px] text-ink-2">{label}</span>)}</span>
              <span className="mt-0.5 block truncate text-[10px] text-ink-3">{entry.source?.name ?? 'Choose a Beholdd connection'}</span></span>
          </button>
        </div>
        {open && <ul role="group" className="ml-6 border-l border-line pl-2"><li role="treeitem" aria-selected={picked}>
          <button type="button" aria-label={`Profile Default on ${spec.name}`} onClick={() => onSelectMedia?.(entry.id)} className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left ${picked ? 'bg-accent/15' : 'hover:bg-surface-2'}`}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${picked ? 'bg-accent' : 'bg-ink-3/40'}`} />
            <span className="min-w-0 flex-1"><span className="block text-xs text-ink">Default</span><span className="block text-[10px] text-ink-3">Movie generation</span></span>
            <Star size={10} className="shrink-0 text-ink-3" aria-label="Default profile" />
            <span className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[9px] text-ink-3">{deploymentLabel(entry.deployment)}</span>
          </button>
        </li></ul>}
      </li>;
    })}
  </ul>;
}

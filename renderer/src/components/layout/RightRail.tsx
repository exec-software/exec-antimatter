import type { ChangeEvent } from 'react';
import { GitMerge, Plus, Server, ShieldCheck, Trash2, Waypoints, Wrench } from 'lucide-react';
import type { ProviderConfig } from '../../types';

interface ProviderDraft {
  name: string;
  apiKey: string;
  baseUrl: string;
  models: string;
}

interface Props {
  providers: ProviderConfig[];
  onSelectProvider: (id: string) => void;
  activeProviderId: string;
  onAddProvider: () => void;
  onChangeDraftField: (field: keyof ProviderDraft) => (event: ChangeEvent<HTMLInputElement>) => void;
  providerDraft: ProviderDraft;
  showAddProvider: boolean;
  onToggleAddProvider: () => void;
  onRemoveProvider: (id: string) => Promise<void>;
  activeModelId: string;
}

export function RightRail({
  providers,
  onSelectProvider,
  activeProviderId,
  onAddProvider,
  onChangeDraftField,
  providerDraft,
  showAddProvider,
  onToggleAddProvider,
  onRemoveProvider,
  activeModelId,
}: Props) {
  const hasActiveProvider = providers.some((provider) => provider.id === activeProviderId);

  return (
    <aside className="hidden w-72 flex-col border-l border-line bg-surface-2 xl:flex">
      <div className="flex items-center gap-2 border-b border-line p-3">
        <Waypoints size={14} className="text-primary" />
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-2">Inference Orchestrator</p>
      </div>

      <section className="border-b border-line p-3">
        <p className="mb-2 text-xs text-ink-3">Active Source</p>
        {providers.length === 0 ? (
          <p className="text-xs text-ink-3">No sources configured</p>
        ) : (
          <div className="space-y-1.5">
            {providers.map((provider) => {
              const isActive = activeProviderId === provider.id;
              return (
                <button
                  key={provider.id}
                  onClick={() => onSelectProvider(provider.id)}
                  className={`flex w-full items-start gap-2 rounded-md border-l-2 px-2.5 py-2 text-left text-xs transition ${
                    isActive
                      ? 'border-primary bg-primary/10 text-ink'
                      : 'border-transparent bg-surface-3/40 text-ink-2 hover:bg-surface-3'
                  }`}
                >
                  <Server size={13} className={`mt-0.5 shrink-0 ${isActive ? 'text-primary' : 'text-ink-3'}`} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{provider.name}</span>
                    <span className="block truncate text-[11px] text-ink-3">{provider.baseUrl}</span>
                    <span className="mt-0.5 block text-[11px] text-ink-2">Active model: {activeModelId || '—'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="border-b border-line p-3">
        <div className="flex items-center justify-between">
          <p className="text-xs uppercase tracking-wide text-ink-3">Sources</p>
          <button
            onClick={onToggleAddProvider}
            className="flex items-center gap-1 rounded border border-primary/50 px-2 py-0.5 text-[11px] text-primary transition hover:bg-primary/10"
          >
            <Plus size={11} strokeWidth={2.5} />
            {showAddProvider ? 'Cancel' : 'Add'}
          </button>
        </div>

        {showAddProvider && (
          <div className="mt-3 space-y-2 rounded-lg border border-line bg-surface-3 p-2">
            <input
              value={providerDraft.name}
              onChange={onChangeDraftField('name')}
              placeholder="Provider name"
              className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
            />
            <input
              value={providerDraft.baseUrl}
              onChange={onChangeDraftField('baseUrl')}
              placeholder="Base URL"
              className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
            />
            <input
              value={providerDraft.apiKey}
              onChange={onChangeDraftField('apiKey')}
              placeholder="API Key"
              type="password"
              className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
            />
            <input
              value={providerDraft.models}
              onChange={onChangeDraftField('models')}
              placeholder="Models (comma separated)"
              className="w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none"
            />
            <button
              onClick={onAddProvider}
              className="w-full rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-surface-0 transition hover:bg-primary-strong"
            >
              Save source
            </button>
          </div>
        )}

        {hasActiveProvider && (
          <button
            onClick={() => onRemoveProvider(activeProviderId)}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded border border-danger/30 bg-transparent px-2 py-1.5 text-xs text-danger transition hover:border-danger/60 hover:bg-danger/10"
          >
            <Trash2 size={12} />
            Remove active source
          </button>
        )}

        {!hasActiveProvider && providers.length > 0 && (
          <p className="mt-3 rounded border border-line bg-surface-3 px-2 py-1.5 text-xs text-ink-3">
            Select a source first to remove it
          </p>
        )}
      </section>

      <section className="p-3">
        <p className="mb-2 text-xs text-ink-3">Controls (placeholder)</p>
        <div className="space-y-2 text-xs text-ink-2">
          <div className="flex items-center gap-2 rounded-md border border-line-soft bg-surface-3/60 p-2">
            <GitMerge size={13} className="text-ink-3" />
            Routing graph: single source
          </div>
          <div className="flex items-center gap-2 rounded-md border border-line-soft bg-surface-3/60 p-2">
            <Wrench size={13} className="text-ink-3" />
            Toolchain: not yet wired
          </div>
          <div className="flex items-center gap-2 rounded-md border border-line-soft bg-surface-3/60 p-2">
            <ShieldCheck size={13} className="text-ink-3" />
            Safety policy: default
          </div>
        </div>
      </section>
    </aside>
  );
}

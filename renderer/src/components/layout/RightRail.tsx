import { GitMerge, Server, Settings, ShieldCheck, Waypoints, Wrench } from 'lucide-react';
import type { ProviderConfig } from '../../types';

interface Props {
  providers: ProviderConfig[];
  onSelectProvider: (id: string) => void;
  activeProviderId: string;
  activeModelId: string;
  onOpenSettings: () => void;
}

export function RightRail({ providers, onSelectProvider, activeProviderId, activeModelId, onOpenSettings }: Props) {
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
                    {isActive && <span className="mt-0.5 block text-[11px] text-ink-2">Active model: {activeModelId || '—'}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <button
          onClick={onOpenSettings}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded border border-line px-2 py-1.5 text-xs text-ink-2 transition hover:border-primary/60 hover:text-ink"
        >
          <Settings size={12} />
          Manage sources
        </button>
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

import { useState } from 'react';
import { Check, RefreshCw, Server, Trash2, TriangleAlert } from 'lucide-react';
import type { ProbeResult, ProviderConfig } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';

interface Props {
  sources: ProviderConfig[];
  onChanged: () => void;
}

const KIND_LABEL: Record<string, string> = {
  beholdd: 'beholdd',
  'llama-cpp': 'llama.cpp',
  ollama: 'Ollama',
  openai: 'OpenAI-compatible',
};

export function SourceList({ sources, onChanged }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ProbeResult>>({});

  const probe = async (source: ProviderConfig, save: boolean) => {
    setBusyId(source.id);
    try {
      const result = await window.electronAPI.providers.probe({
        baseUrl: source.baseUrl,
        apiKey: source.apiKey || undefined,
      });
      setResults((prev) => ({ ...prev, [source.id]: result }));

      if (save && result.ok) {
        await window.electronAPI.providers.add({
          ...source,
          models: result.models.map((model) => ({ id: model.id, name: model.name })),
        });
        onChanged();
      }
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (source: ProviderConfig) => {
    if (!window.confirm(`Remove ${source.name}?`)) return;
    await window.electronAPI.providers.remove(source.id);
    onChanged();
  };

  if (!sources.length) {
    return (
      <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-xs text-ink-3">
        No sources yet. Add one below — beholdd for the local engine, or any OpenAI-compatible endpoint.
      </p>
    );
  }

  return (
    <div className="grid gap-2">
      {sources.map((source) => {
        const result = results[source.id];
        const busy = busyId === source.id;
        return (
          <div key={source.id} className="rounded-xl border border-line bg-surface-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Server size={14} className="shrink-0 text-primary" />
              <span className="text-sm font-semibold text-ink">{source.name}</span>
              <span className="rounded-full border border-line bg-surface-3 px-2 py-0.5 text-[10px] uppercase tracking-wide text-ink-3">
                {KIND_LABEL[source.kind ?? ''] ?? 'OpenAI-compatible'}
              </span>
              <span className="font-mono text-[11px] text-ink-3">{source.baseUrl}</span>

              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => probe(source, false)}
                  disabled={busy}
                  title="Check that the source answers"
                  className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:opacity-40"
                >
                  {busy ? <AtomIndicator phase="thinking" size={13} /> : <Check size={12} />}
                  Test
                </button>
                <button
                  type="button"
                  onClick={() => probe(source, true)}
                  disabled={busy}
                  title="Ask the source which models it serves and save the list"
                  className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:opacity-40"
                >
                  <RefreshCw size={12} />
                  Refresh models
                </button>
                <button
                  type="button"
                  onClick={() => remove(source)}
                  title={`Remove ${source.name}`}
                  aria-label={`Remove ${source.name}`}
                  className="rounded-md border border-danger/30 px-2 py-1 text-[11px] text-danger transition hover:border-danger/60 hover:bg-danger/10"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {source.models.length === 0 ? (
                <span className="text-[11px] text-ink-3">No models listed — refresh once the server is up.</span>
              ) : (
                source.models.map((model) => (
                  <span key={model.id} className="rounded-md border border-line bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-ink-2">
                    {model.id}
                  </span>
                ))
              )}
            </div>

            {result && (
              <p className={`mt-2 flex items-center gap-1.5 text-[11px] ${result.ok ? 'text-accent' : 'text-danger'}`}>
                {result.ok ? <Check size={12} /> : <TriangleAlert size={12} />}
                {result.ok
                  ? `answered in ${result.latencyMs} ms · ${result.models.length} model${result.models.length === 1 ? '' : 's'}`
                  : result.error}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

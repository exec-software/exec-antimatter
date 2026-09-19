import { useState } from 'react';
import { Check, Plus, ServerCog, TriangleAlert } from 'lucide-react';
import type { ProbeResult, ProviderConfig, SourceKind } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';

interface Props {
  onAdded: () => void;
  prefill?: { kind: SourceKind; baseUrl: string } | null;
}

interface KindPreset {
  id: SourceKind;
  label: string;
  blurb: string;
  baseUrl: string;
  needsKey: boolean;
}

const KINDS: KindPreset[] = [
  { id: 'beholdd', label: 'beholdd', blurb: 'Our own engine, OpenAI-compatible', baseUrl: 'http://127.0.0.1:6768/v1', needsKey: false },
  { id: 'llama-cpp', label: 'llama.cpp', blurb: 'llama-server, usually port 8080', baseUrl: 'http://127.0.0.1:8080/v1', needsKey: false },
  { id: 'ollama', label: 'Ollama', blurb: "Ollama's OpenAI layer, port 11434", baseUrl: 'http://127.0.0.1:11434/v1', needsKey: false },
  { id: 'openai', label: 'OpenAI-compatible', blurb: 'Any hosted endpoint with a key', baseUrl: 'https://api.openai.com/v1', needsKey: true },
];

const inputClass =
  'w-full rounded-md border border-line bg-surface-3 px-2.5 py-2 text-xs text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none';

export function AddSourceForm({ onAdded, prefill }: Props) {
  const initial = KINDS.find((candidate) => candidate.id === prefill?.kind) ?? KINDS[0];
  const [kind, setKind] = useState<KindPreset>(initial);
  const [name, setName] = useState(initial.label);
  const [baseUrl, setBaseUrl] = useState(prefill?.baseUrl ?? initial.baseUrl);
  const [apiKey, setApiKey] = useState('');
  const [probing, setProbing] = useState(false);
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [saving, setSaving] = useState(false);

  const selectKind = (preset: KindPreset) => {
    setKind(preset);
    setName(preset.label);
    setBaseUrl(preset.baseUrl);
    setResult(null);
  };

  const test = async () => {
    setProbing(true);
    setResult(null);
    try {
      setResult(await window.electronAPI.providers.probe({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim() || undefined }));
    } finally {
      setProbing(false);
    }
  };

  const add = async () => {
    if (!result?.ok) return;
    setSaving(true);
    try {
      const config: ProviderConfig = {
        id: crypto.randomUUID(),
        name: name.trim() || kind.label,
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim(),
        models: result.models.map((model) => ({
          id: model.id,
          name: model.name,
          ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
          ...(model.vision !== undefined ? { vision: model.vision } : {}),
        })),
        supportsStreaming: true,
        kind: kind.id,
        createdAt: Date.now(),
      };
      await window.electronAPI.providers.add(config);
      setApiKey('');
      setResult(null);
      onAdded();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-surface-2 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Plus size={15} className="text-primary" />
        Add a source
      </h3>
      <p className="mt-1 text-xs text-ink-3">
        Antimatter talks to every source over the OpenAI-compatible API, then asks it which models it serves.
      </p>

      <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {KINDS.map((preset) => {
          const active = preset.id === kind.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => selectKind(preset)}
              className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                active ? 'border-primary/60 bg-primary/10' : 'border-line hover:border-line hover:bg-surface-3'
              }`}
            >
              <ServerCog size={14} className={`mt-0.5 shrink-0 ${active ? 'text-primary' : 'text-ink-3'}`} />
              <span className="min-w-0">
                <span className={`block text-xs font-medium ${active ? 'text-ink' : 'text-ink-2'}`}>{preset.label}</span>
                <span className="block truncate text-[11px] text-ink-3">{preset.blurb}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] uppercase tracking-wide text-ink-3">
          Name
          <input className={`mt-1 ${inputClass}`} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="text-[11px] uppercase tracking-wide text-ink-3">
          Base URL
          <input
            className={`mt-1 ${inputClass}`}
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              setResult(null);
            }}
            placeholder="http://127.0.0.1:6768/v1"
          />
        </label>
      </div>

      <label className="mt-2 block text-[11px] uppercase tracking-wide text-ink-3">
        API key {kind.needsKey ? '' : '(optional for local servers)'}
        <input
          type="password"
          className={`mt-1 ${inputClass}`}
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder={kind.needsKey ? 'sk-…' : 'usually blank'}
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={test}
          disabled={probing || !baseUrl.trim()}
          className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:opacity-40"
        >
          {probing ? <AtomIndicator phase="thinking" size={14} /> : <ServerCog size={13} />}
          {probing ? 'Connecting…' : 'Test connection'}
        </button>

        <button
          type="button"
          onClick={add}
          disabled={!result?.ok || saving}
          className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-surface-0 transition hover:bg-primary-strong disabled:cursor-not-allowed disabled:bg-surface disabled:text-ink-3"
        >
          <Plus size={13} strokeWidth={2.5} />
          Add source
        </button>

        {result && (
          <span className={`flex items-center gap-1.5 text-[11px] ${result.ok ? 'text-accent' : 'text-danger'}`}>
            {result.ok ? <Check size={13} /> : <TriangleAlert size={13} />}
            {result.ok
              ? `${result.models.length} model${result.models.length === 1 ? '' : 's'} · ${result.latencyMs} ms`
              : result.error}
          </span>
        )}
      </div>

      {result?.ok && result.models.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {result.models.map((model) => (
            <span
              key={model.id}
              className="rounded-md border border-line bg-surface-3 px-2 py-1 font-mono text-[11px] text-ink-2"
              title={model.loaded === undefined ? undefined : model.loaded ? 'resident' : 'not loaded yet'}
            >
              {model.id}
              {model.loaded && <span className="ml-1.5 text-accent">●</span>}
            </span>
          ))}
        </div>
      )}

      {result?.ok && result.models.length === 0 && (
        <p className="mt-2 text-[11px] text-ink-3">
          The source answered but lists no models. Add it anyway and configure models on the server.
        </p>
      )}
    </div>
  );
}

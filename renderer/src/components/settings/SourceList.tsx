import { useEffect, useMemo, useState } from 'react';
import { Check, CircleStop, KeyRound, Play, RefreshCw, RotateCw, Server, Trash2, TriangleAlert, X } from 'lucide-react';
import type { BeholddInfo, BeholddStatus, ProbeResult, ProviderConfig } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';

interface Props {
  sources: ProviderConfig[];
  onChanged: () => void;
}

const KIND_LABEL: Record<string, string> = {
  beholdd: 'beholdd',
  'llama-cpp': 'llama.cpp',
  ollama: 'Ollama',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  'opencode-zen': 'OpenCode Zen',
  'openai-compatible': 'Compatible endpoint',
};

const PROTOCOL_LABEL = {
  'openai-chat': 'Chat Completions',
  'openai-responses': 'Responses',
  'anthropic-messages': 'Messages',
} as const;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** The loopback address a source points at, or null when it is somewhere else entirely. */
function localTarget(source: ProviderConfig): { host: string; port: number } | null {
  if (source.kind !== 'beholdd') return null;
  try {
    const url = new URL(source.baseUrl);
    if (!LOOPBACK.has(url.hostname)) return null;
    return { host: url.hostname, port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80) };
  } catch {
    return null;
  }
}

/**
 * Whether Antimatter may start and stop the server behind a source.
 *
 * Being a beholdd on this machine is not enough, and assuming it was is a bug worth spelling
 * out: a locally-running beholdd someone else manages — a systemd unit, another checkout — looks
 * identical from here. Offering Start for one of those launches *our* bundled binary at *their*
 * port, which fails with "Address already in use" if you are lucky and fights over the port if
 * you are not.
 *
 * So the test is the address, not the flavour: a source is ours only when it points at the
 * address our own server occupies, or would occupy if it were started.
 */
function managedByUs(
  source: ProviderConfig,
  own: { host: string; port: number } | null
): { host: string; port: number } | null {
  const target = localTarget(source);
  // Both sides are loopback by construction, so the port alone identifies the server.
  return target && own && target.port === own.port ? target : null;
}

const buttonClass =
  'flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:opacity-40';

export function SourceList({ sources, onChanged }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ProbeResult>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<Record<string, string>>({});
  const [credentialSourceId, setCredentialSourceId] = useState<string | null>(null);
  const [credential, setCredential] = useState('');
  const [server, setServer] = useState<BeholddStatus | null>(null);
  const [info, setInfo] = useState<BeholddInfo | null>(null);

  const hasLocal = useMemo(() => sources.some((source) => localTarget(source)), [sources]);

  // Where our own server lives: where our process is running, or where it would start if asked.
  // An adopted listener deliberately produces null while running so no lifecycle controls appear.
  const ownAddress = useMemo(
    () =>
      server?.running
        ? server.ownership === 'app' && server.host && server.port
          ? { host: server.host, port: server.port }
          : null
        : info
          ? { host: info.defaultHost, port: info.defaultPort }
          : null,
    [server, info]
  );

  useEffect(() => {
    window.electronAPI.beholdd.info().then(setInfo).catch(() => {});
  }, []);

  // Poll while Settings is open so the button reflects a server that died on its own.
  useEffect(() => {
    if (!hasLocal) return;
    let cancelled = false;
    const tick = () => {
      window.electronAPI.beholdd
        .status()
        .then((next) => {
          if (!cancelled) setServer(next);
        })
        .catch(() => {});
    };
    tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasLocal]);

  const probe = async (source: ProviderConfig, save: boolean) => {
    setBusyId(source.id);
    try {
      const result = save
        ? await window.electronAPI.providers.refresh(source.id)
        : await window.electronAPI.providers.test(source.id);
      setResults((prev) => ({ ...prev, [source.id]: result }));

      if (save && result.ok) {
        onChanged();
      }
      return result;
    } finally {
      setBusyId(null);
    }
  };

  /** Runs one lifecycle action, then refreshes the model list so the picker fills in. */
  const control = async (source: ProviderConfig, action: 'start' | 'stop' | 'restart') => {
    const target = managedByUs(source, ownAddress);
    if (!target) return;

    setBusyId(source.id);
    setErrors((prev) => ({ ...prev, [source.id]: '' }));
    try {
      const next =
        action === 'stop'
          ? await window.electronAPI.beholdd.stop()
          : await window.electronAPI.beholdd[action]({ host: target.host, port: target.port });
      setServer(next);

      if (action !== 'stop') {
        if (next.ready) {
          setBusyId(null);
          await probe(source, true);
        } else {
          const exit = next.lastExit;
          setErrors((prev) => ({
            ...prev,
            [source.id]: exit
              ? `Server exited immediately (code ${exit.code ?? 'null'}${exit.signal ? `, ${exit.signal}` : ''}). See the log in the beholdd panel below.`
              : next.running
                ? 'Server process is running, but its model endpoint is not ready. See the log in the beholdd panel below.'
                : 'Server did not start. See the log in the beholdd panel below.',
          }));
        }
      }
    } catch (err) {
      const detail = (err as Error).message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
      setErrors((prev) => ({ ...prev, [source.id]: detail }));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (source: ProviderConfig) => {
    if (!window.confirm(`Remove ${source.name}?`)) return;
    await window.electronAPI.providers.remove(source.id);
    onChanged();
  };

  const replaceCredential = async (source: ProviderConfig) => {
    const nextCredential = credential.trim();
    if (!nextCredential) return;
    setBusyId(source.id);
    setErrors((prev) => ({ ...prev, [source.id]: '' }));
    setNotices((prev) => ({ ...prev, [source.id]: '' }));
    try {
      await window.electronAPI.providers.replaceCredential(source.id, nextCredential);
      setCredential('');
      setCredentialSourceId(null);
      setNotices((prev) => ({
        ...prev,
        [source.id]: 'Credential replaced; source and model bindings were preserved.',
      }));
      onChanged();
    } catch (err) {
      const detail = (err as Error).message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
      setErrors((prev) => ({ ...prev, [source.id]: detail }));
    } finally {
      setBusyId(null);
    }
  };

  if (!sources.length) {
    return (
      <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-xs text-ink-3">
        No sources yet. Add OpenAI, Anthropic, OpenCode Zen, beholdd, or another compatible endpoint below.
      </p>
    );
  }

  return (
    <div className="grid gap-2">
      {sources.map((source) => {
        const result = results[source.id];
        const error = errors[source.id];
        const notice = notices[source.id];
        const busy = busyId === source.id;
        const local = localTarget(source);
        const target = managedByUs(source, ownAddress);
        // Local, a beholdd, but not ours: someone else started it and it is not ours to stop.
        const external = !!local && !target;
        const running = !!target && !!server?.running && server.port === target.port;
        const ready = running && !!server?.ready;
        const externalReady =
          external && server?.ownership === 'external' && server.port === local?.port && server.ready;

        return (
          <div key={source.id} className="rounded-xl border border-line bg-surface-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Server size={14} className={`shrink-0 ${ready || externalReady ? 'text-accent' : 'text-primary'}`} />
              <span className="text-sm font-semibold text-ink">{source.name}</span>
              <span className="rounded-full border border-line bg-surface-3 px-2 py-0.5 text-[10px] uppercase tracking-wide text-ink-3">
                {KIND_LABEL[source.kind ?? ''] ?? 'OpenAI-compatible'}
              </span>
              <span className="rounded-full border border-line bg-surface-3 px-2 py-0.5 text-[10px] text-ink-3">
                {PROTOCOL_LABEL[source.protocol ?? 'openai-chat']}
              </span>
              <span className="font-mono text-[11px] text-ink-3">{source.baseUrl}</span>
              {target && (
                <span className={`text-[11px] ${ready ? 'text-accent' : 'text-ink-3'}`}>
                  {running ? `${ready ? 'ready' : 'starting'} · pid ${server?.pid}` : 'stopped'}
                </span>
              )}
              {external && (
                <span
                  className="text-[11px] text-ink-3"
                  title={`Antimatter's own server uses port ${info?.defaultPort ?? '?'}. This one is managed by another process — a service, or another checkout. Test it here; start and stop it wherever it came from.`}
                >
                  {externalReady ? 'ready · managed outside Antimatter' : 'managed outside Antimatter'}
                </span>
              )}

              <div className="ml-auto flex items-center gap-1">
                {target && (
                  <>
                    <button
                      type="button"
                      onClick={() => control(source, running ? 'stop' : 'start')}
                      disabled={busy}
                      title={running ? 'Stop the local server' : 'Start the local server'}
                      className={
                        running
                          ? 'flex items-center gap-1.5 rounded-md border border-danger/40 px-2 py-1 text-[11px] text-danger transition hover:bg-danger/10 disabled:opacity-40'
                          : 'flex items-center gap-1.5 rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-surface-0 transition hover:bg-primary-strong disabled:opacity-40'
                      }
                    >
                      {busy ? <AtomIndicator phase="thinking" size={13} /> : running ? <CircleStop size={12} /> : <Play size={12} />}
                      {running ? 'Stop' : 'Connect'}
                    </button>
                    {running && (
                      <button
                        type="button"
                        onClick={() => control(source, 'restart')}
                        disabled={busy}
                        title="Stop the server and start it again"
                        className={buttonClass}
                      >
                        <RotateCw size={12} />
                        Reconnect
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => probe(source, false)}
                  disabled={busy}
                  title="Check that the source answers"
                  className={buttonClass}
                >
                  {busy && !target ? <AtomIndicator phase="thinking" size={13} /> : <Check size={12} />}
                  Test
                </button>
                <button
                  type="button"
                  onClick={() => probe(source, true)}
                  disabled={busy}
                  title="Ask the source which models it serves and save the list"
                  className={buttonClass}
                >
                  <RefreshCw size={12} />
                  Refresh models
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCredential('');
                    setCredentialSourceId((current) => (current === source.id ? null : source.id));
                    setErrors((prev) => ({ ...prev, [source.id]: '' }));
                  }}
                  disabled={busy}
                  title={source.credentialConfigured ? 'Replace the stored API key' : 'Add an API key'}
                  className={buttonClass}
                >
                  <KeyRound size={12} />
                  {source.credentialConfigured ? 'Rotate key' : 'Add key'}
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

            {credentialSourceId === source.id && (
              <form
                className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface-3 p-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void replaceCredential(source);
                }}
              >
                <label className="min-w-48 flex-1 text-[10px] font-medium uppercase tracking-wide text-ink-3">
                  New API key
                  <input
                    type="password"
                    value={credential}
                    onChange={(event) => setCredential(event.target.value)}
                    autoComplete="new-password"
                    autoFocus
                    className="mt-1 w-full rounded-md border border-line bg-surface-2 px-2 py-1.5 font-mono text-xs normal-case tracking-normal text-ink focus:border-primary/60 focus:outline-none"
                  />
                </label>
                <button type="submit" disabled={busy || !credential.trim()} className={buttonClass}>
                  <KeyRound size={12} /> Save key
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCredential('');
                    setCredentialSourceId(null);
                  }}
                  className={`${buttonClass} px-1.5`}
                  aria-label="Cancel credential change"
                >
                  <X size={12} />
                </button>
                <p className="basis-full text-[10px] text-ink-3">
                  The new key is sent once to the main process and is never returned to this view.
                </p>
              </form>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {source.models.length === 0 ? (
                <span className="text-[11px] text-ink-3">No models listed — refresh once the server is up.</span>
              ) : (
                source.models.map((model) => (
                  <span
                    key={model.id}
                    // A Model Hub download is registered by its absolute path, which says less than its name.
                    title={model.id.startsWith('/') ? model.id : undefined}
                    className="rounded-md border border-line bg-surface-3 px-2 py-0.5 font-mono text-[11px] text-ink-2"
                  >
                    {model.id.startsWith('/') ? model.name : model.id}
                  </span>
                ))
              )}
            </div>

            {error && (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] text-danger">
                <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                {error}
              </p>
            )}

            {notice && <p className="mt-2 text-[11px] text-accent">{notice}</p>}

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

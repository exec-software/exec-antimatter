import { useEffect, useState } from 'react';
import { CircleStop, Cpu, FolderOpen, Play, Plug, RotateCw, TriangleAlert } from 'lucide-react';
import type { BeholddInfo, BeholddStatus, SourceKind } from '../../types';
import { AtomIndicator } from '../status/AtomIndicator';

interface Props {
  onUseAsSource: (prefill: { kind: SourceKind; baseUrl: string }) => void;
}

const inputClass =
  'w-full rounded-md border border-line bg-surface-3 px-2.5 py-2 font-mono text-[11px] text-ink placeholder:text-ink-3 focus:border-primary/60 focus:outline-none';

const formatBuilt = (value: string | undefined) => (value ? new Date(value).toLocaleString() : 'unknown');

export function BeholddPanel({ onUseAsSource }: Props) {
  const [info, setInfo] = useState<BeholddInfo | null>(null);
  const [status, setStatus] = useState<BeholddStatus | null>(null);
  const [configPath, setConfigPath] = useState('');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('6768');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    window.electronAPI.beholdd.info().then((loaded) => {
      setInfo(loaded);
      setConfigPath((current) => current || loaded.defaultConfigPath);
      setHost(loaded.defaultHost);
      setPort(String(loaded.defaultPort));
    });
  }, []);

  // Poll while the panel is open so the status and log tail stay current.
  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      window.electronAPI.beholdd.status().then((next) => {
        if (!cancelled) setStatus(next);
      });
    };
    tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      setStatus(await window.electronAPI.beholdd.start({ configPath, host, port: Number(port) || undefined }));
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+':\s*/, ''));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      setStatus(await window.electronAPI.beholdd.stop());
    } finally {
      setBusy(false);
    }
  };

  /** Stop and start in one action, for a server that is up but wedged. */
  const reconnect = async () => {
    setBusy(true);
    setError('');
    try {
      setStatus(await window.electronAPI.beholdd.restart({ configPath, host, port: Number(port) || undefined }));
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+':\s*/, ''));
    } finally {
      setBusy(false);
    }
  };

  const browse = async () => {
    const chosen = await window.electronAPI.workspace.chooseFile({ title: 'Choose a beholdd config' });
    if (chosen) setConfigPath(chosen);
  };

  const running = status?.running ?? false;
  const ready = status?.ready ?? false;
  const owned = status?.ownership === 'app';
  const external = status?.ownership === 'external';
  const manifest = info?.manifest ?? null;

  return (
    <div className="rounded-xl border border-line bg-surface-2 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
        <AtomIndicator phase={ready ? 'streaming' : running ? 'thinking' : 'idle'} size={16} />
        Local beholdd server
      </h3>

      {info && !info.installed ? (
        external ? (
          <p className="mt-2 text-xs text-ink-3">
            Using a server that was already running. The bundled binary is not installed in this build.
          </p>
        ) : (
          <p className="mt-2 flex items-start gap-2 text-xs text-danger">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            Not vendored yet. Run <code className="font-mono">npm run deps:sync</code> to cut a release build and copy it to{' '}
            <code className="font-mono">{info.binaryPath}</code>.
          </p>
        )
      ) : (
        <p className="mt-1 text-xs text-ink-3">
          {manifest ? (
            <>
              v{manifest.version ?? '?'} · commit {manifest.commit ?? '?'}
              {manifest.dirty && ' (dirty tree)'} · built {formatBuilt(manifest.builtAt)}
            </>
          ) : (
            'Vendored build present.'
          )}
        </p>
      )}

      <div className="mt-3 grid gap-2">
        <label className="text-[11px] uppercase tracking-wide text-ink-3">
          Config
          <span className="mt-1 flex gap-1.5">
            <input className={inputClass} value={configPath} onChange={(event) => setConfigPath(event.target.value)} />
            <button
              type="button"
              onClick={browse}
              title="Choose a config file"
              className="flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2 text-[11px] text-ink-2 transition hover:border-primary/60 hover:text-ink"
            >
              <FolderOpen size={13} />
              Browse
            </button>
          </span>
        </label>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-[11px] uppercase tracking-wide text-ink-3">
            Host
            <input className={`mt-1 ${inputClass}`} value={host} onChange={(event) => setHost(event.target.value)} />
          </label>
          <label className="text-[11px] uppercase tracking-wide text-ink-3">
            Port
            <input className={`mt-1 ${inputClass}`} value={port} onChange={(event) => setPort(event.target.value)} />
          </label>
        </div>
      </div>

      {info && (
        <p className="mt-2 text-[11px] text-ink-3">
          beholdd v2 uses its own strict config; the build ships an example at{' '}
          <code className="font-mono">{info.exampleConfigPath}</code>. It serves dense `qwen3` and mixture-of-experts
          `qwen3moe` GGUF checkpoints.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!external && (
          <button
            type="button"
            onClick={owned ? stop : start}
            disabled={busy || (!owned && (info ? !info.installed : true))}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
              owned
                ? 'border border-danger/40 text-danger hover:bg-danger/10'
                : 'bg-primary text-surface-0 hover:bg-primary-strong'
            }`}
          >
            {owned ? <CircleStop size={13} /> : <Play size={13} />}
            {owned ? 'Stop server' : 'Connect'}
          </button>
        )}

        {owned && (
          <button
            type="button"
            onClick={reconnect}
            disabled={busy}
            title="Stop the server and start it again"
            className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-2 transition hover:border-primary/60 hover:text-ink disabled:opacity-40"
          >
            <RotateCw size={13} />
            Reconnect
          </button>
        )}

        {external && (
          <span className="rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-2">
            Externally managed
          </span>
        )}

        {ready && status?.port && (
          <button
            type="button"
            onClick={() => onUseAsSource({ kind: 'beholdd', baseUrl: `http://${status.host}:${status.port}/v1` })}
            className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs text-ink-2 transition hover:border-primary/60 hover:text-ink"
          >
            <Plug size={13} />
            Use as source
          </button>
        )}

        <span className="text-[11px] text-ink-3">
          {external
            ? `ready · external · ${status?.host}:${status?.port}`
            : owned
              ? `${ready ? 'ready' : 'starting'} · pid ${status?.pid} · ${status?.host}:${status?.port}`
              : status?.lastExit
                ? `last exit: code ${status.lastExit.code ?? 'null'}${status.lastExit.signal ? ` (${status.lastExit.signal})` : ''}`
                : 'stopped'}
        </span>
      </div>

      {/* Measured on an AMD Ryzen AI MAX+ 395: 0.85 tok/s here against 50 tok/s on a Vulkan
          build of the same model. Worth saying out loud, because the difference does not look
          like a configuration problem from the chat window — it looks like a hang. */}
      {!external && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-ink-3">
          <Cpu size={12} className="mt-0.5 shrink-0" />
          <span>
            This bundled build executes on the CPU only — its own serving notes say so, and there is no GPU path in it.
            For a GPU-backed engine, add that server as its own source in Settings; a Vulkan build of the same
            checkpoint runs roughly sixty times faster on this machine.
          </span>
        </p>
      )}

      {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}

      {status && status.logs.length > 0 && (
        <pre className="mt-3 max-h-32 overflow-auto rounded-lg border border-line-soft bg-surface-0 p-2 font-mono text-[10px] leading-relaxed text-ink-2">
          {status.logs.slice(-12).join('\n')}
        </pre>
      )}
    </div>
  );
}

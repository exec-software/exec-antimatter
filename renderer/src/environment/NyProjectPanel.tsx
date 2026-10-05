import { useEffect, useRef, useState } from 'react';
import { CheckCheck, FolderPlus, Hammer, RefreshCw, SearchCode, Settings2, X } from 'lucide-react';
import type { NyBuildResult, NyStatus } from '../../../src/api/ny';
import { actions, active, useEnvironment } from './store';

const button = 'inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-ink-2 hover:border-primary hover:text-ink disabled:opacity-40';
const readable = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');

export function NyProjectPanel() {
  const environment = useEnvironment();
  const file = active(); const ny = !!file && /\.ny$/i.test(file.path); const nil = !!file && /\.nil$/i.test(file.path);
  const [status, setStatus] = useState<NyStatus | null>(null);
  const [creating, setCreating] = useState(false); const [name, setName] = useState('ny-project');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [result, setResult] = useState<NyBuildResult | null>(null);
  const current = useRef(''); current.current = JSON.stringify([environment.root, file?.path, file?.text]);
  const working = busy || environment.nyBuilding;
  useEffect(() => {
    let alive = true; setResult(null); setError('');
    void window.electronAPI.ny.status().then(value => { if (alive) setStatus(value); }).catch(reason => { if (alive) setError(readable(reason)); });
    return () => { alive = false; };
  }, [environment.root]);
  useEffect(() => { setResult(null); }, [file?.path, file?.text]);
  const selectSdk = async () => {
    setBusy(true); setError('');
    try { const next = await window.electronAPI.ny.chooseSdk(); if (next) { setStatus(next); window.dispatchEvent(new Event('antimatter:ny-sdk-changed')); } }
    catch (reason) { setError(readable(reason)); } finally { setBusy(false); }
  };
  const restart = async () => {
    setBusy(true); setError('');
    try { setStatus(await window.electronAPI.ny.restart()); window.dispatchEvent(new Event('antimatter:ny-sdk-changed')); }
    catch (reason) { setError(readable(reason)); } finally { setBusy(false); }
  };
  const build = async (mode: 'check' | 'build') => {
    if (!file) return; setBusy(true); setError(''); setResult(null);
    const snapshot = current.current; const token = actions.setNyBuilding(true);
    try {
      if (!await actions.saveAll()) return;
      if (snapshot !== current.current) return;
      const next = await window.electronAPI.ny[mode](file.path);
      if (snapshot !== current.current) return;
      setResult(next);
      window.dispatchEvent(new CustomEvent('antimatter:ny-diagnostics', { detail: { path: file.path, text: file.text, diagnostics: next.diagnostics } }));
    } catch (reason) { if (snapshot === current.current) setError(readable(reason)); }
    finally { actions.setNyBuilding(false, token); setBusy(false); }
  };
  const create = async () => {
    setBusy(true); setError('');
    try {
      if (!await actions.saveAll()) return;
      const project = await window.electronAPI.ny.createProject(name.trim());
      if (project) { await actions.open(project.root); await actions.openFile(project.entry); setCreating(false); }
    } catch (reason) { setError(readable(reason)); } finally { setBusy(false); }
  };
  return <section aria-label="Ny tools" className="shrink-0 border-b border-line bg-surface-2 px-2 py-1.5">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={button} disabled={working} onClick={() => setCreating(!creating)}><FolderPlus size={12} />New Ny project</button>
      {(ny || nil || creating) && <>
        <button type="button" className={button} disabled={working} onClick={() => void selectSdk()} title={status?.sdkPath ?? 'Choose your Ny SDK'}><Settings2 size={12} />Ny SDK</button>
        {ny && <button type="button" className={button} disabled={working || !status?.lsp} onClick={() => void restart()} title="Restart Ny language tools" aria-label="Restart Ny language tools"><RefreshCw size={12} /></button>}
        {ny && <>
          <button type="button" className={button} disabled={working || !status?.compiler} onClick={() => void build('check')} title="Save open files and check with the Ny compiler"><CheckCheck size={12} />Check</button>
          <button type="button" className={button} disabled={working || !status?.compiler} onClick={() => void build('build')} title="Save open files and build NIL"><Hammer size={12} />Build</button>
        </>}
        <span className="truncate text-[10px] text-ink-3" title={status?.sdkPath ?? ''}>{working ? 'Working…' : status?.message ?? 'Finding Ny SDK…'}</span>
      </>}
      {environment.nyBuilding && <button type="button" className={button} onClick={() => void actions.stop()}><X size={12} />Cancel build</button>}
    </div>
    {creating && <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void create(); }}>
      <label className="text-xs text-ink-2">Project name <input aria-label="Ny project name" value={name} onChange={event => setName(event.target.value)} maxLength={80} className="ml-2 rounded border border-line bg-surface px-2 py-1 text-ink focus:border-primary focus:outline-none" /></label>
      <button className={button} disabled={working || !/^[A-Za-z0-9][A-Za-z0-9 _-]{0,79}$/.test(name.trim())}>Choose folder & create</button>
      <span className="text-[10px] text-ink-3">Creates source, a runnable smoke test, and a README in a new folder.</span>
    </form>}
    {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    {result && <div role="status" className="mt-2 max-h-28 overflow-auto text-xs">
      <p className={result.success ? 'text-success' : 'text-danger'}>{result.success ? result.artifact ? 'Build succeeded.' : 'Compiler check passed.' : 'Compiler check failed.'}</p>
      {result.artifact && <p className="select-text break-all text-[10px] text-ink-3">{result.artifact}</p>}
      {result.artifact && <button type="button" className={`${button} mt-1`} onClick={() => void actions.openFile(result.artifact!)}><SearchCode size={12} />Inspect NIL</button>}
      {result.diagnostics.map((diagnostic, index) => <button key={index} type="button" className="block text-left text-danger hover:underline" onClick={() => diagnostic.path && void actions.reveal(diagnostic.path, diagnostic.range.start.line + 1)}>
        {diagnostic.path}:{diagnostic.range.start.line + 1} · {diagnostic.message}
      </button>)}
    </div>}
  </section>;
}

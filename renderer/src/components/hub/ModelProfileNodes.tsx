import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { InferenceNode } from '../../../../src/api/nodes';

/** Probe only when the profile's connection section is open. Selecting peers records intent. */
export function ModelProfileNodes({ value, onChange }: { value: string; onChange(value: string): void }) {
  const [nodes, setNodes] = useState<InferenceNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const probing = useRef(false);
  const refresh = async () => {
    if (probing.current) return;
    probing.current = true; setLoading(true); setError('');
    try {
      const api = window.electronAPI?.nodes;
      if (!api?.list) throw new Error('Node discovery is unavailable. Enter addresses below.');
      const found = await api.list();
      if (mounted.current) setNodes(found);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally { probing.current = false; if (mounted.current) setLoading(false); }
  };
  useEffect(() => { mounted.current = true; void refresh(); return () => { mounted.current = false; }; }, []);
  const selected = new Set(value.split(/\s+/).filter(Boolean));
  return <div className="mt-4 border-t border-line pt-3" aria-label="Available inference nodes">
    <div className="flex items-center justify-between gap-2"><span className="text-[11px] text-ink-2">Available inference nodes</span>
      <button type="button" className="inline-flex items-center gap-1 text-[10px] text-ink-3 hover:text-ink disabled:opacity-40" disabled={loading} onClick={() => void refresh()}><RefreshCw size={11} />Refresh nodes</button></div>
    {loading && <p role="status" className="mt-2 text-[10px] text-ink-3">Checking nodes…</p>}
    {error && <p role="alert" className="mt-2 text-[10px] text-warning">{error}</p>}
    {!loading && !error && !nodes.length && <p className="mt-2 text-[10px] text-ink-3">No nodes discovered. Add peers under Settings → Models &amp; providers → Inference nodes, or enter addresses below.</p>}
    <ul className="mt-2 space-y-2">{nodes.map((node) => <li key={node.key}>
      <label className="flex flex-wrap items-start gap-x-2 gap-y-1 text-[11px] text-ink-2">
        <input type="checkbox" aria-label={`Use inference node ${node.name}`} className="mt-0.5" checked={selected.has(node.key)} onChange={(event) => {
          const next = new Set(selected); if (event.target.checked) next.add(node.key); else next.delete(node.key); onChange([...next].join('\n'));
        }} />
        <span className="min-w-0 flex-1">{node.name}<span className="ml-2 break-all font-mono text-[10px] text-ink-3">{node.key}</span></span>
        <span className="text-[10px] text-ink-3" title={node.capacityFrom === 'driver' ? 'Measured by this machine’s driver.' : node.capacityFrom === 'agent' ? 'Reported by a paired node agent.' : 'Memory capacity has not been reported.'}>
          {node.memoryTotal !== null ? `${((node.memoryFree ?? 0) / 1024 ** 3).toFixed(0)} of ${(node.memoryTotal / 1024 ** 3).toFixed(0)} GiB free` : node.local || node.paired ? 'capacity unknown' : 'not measured'}</span>
        <span className={`text-[10px] ${node.reachable ? 'text-success' : 'text-ink-3'}`}>{node.local ? 'this machine' : node.reachable ? 'answering' : node.startable ? 'down · startable' : 'down'}</span>
      </label>
      {node.agentError && <p className="mt-1 text-[10px] text-warning">{node.agentError}</p>}
      {!!node.checkpoints.length && <p className="mt-1 text-[10px] text-ink-3">Prepared: {node.checkpoints.map((checkpoint) => checkpoint.name).join(', ')}</p>}
    </li>)}</ul>
  </div>;
}

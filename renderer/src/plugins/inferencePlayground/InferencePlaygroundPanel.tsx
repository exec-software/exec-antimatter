import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Clipboard, Play, Square } from 'lucide-react';
import {
  MAX_PLAYGROUND_OUTPUT_TOKENS,
  MAX_PLAYGROUND_PROMPT_BYTES,
  playgroundEndpoint,
  type InferencePlaygroundApi,
  type InferencePlaygroundResult,
} from '../../../../src/api/inferencePlayground';
import { useShell } from '../shell';
import { isPlaygroundOutputLimit, usePlaygroundOutputLimit } from './settings';
import './playground.css';

const modelKey = (providerId: string, modelId: string): string => JSON.stringify([providerId, modelId]);
const formatNumber = (number: number): string => number.toLocaleString();
const formatElapsed = (ms: number): string => ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
const control = 'min-w-0 rounded-md border border-line bg-surface-0 px-2.5 py-2 text-xs text-ink focus-visible:border-primary focus-visible:outline-none disabled:opacity-50';
const label = 'text-xs font-medium text-ink-2';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-line px-3 py-2 text-xs font-medium hover:bg-surface-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';

interface ActiveRun {
  id: string;
  stopping: boolean;
}

export function InferencePlaygroundPanel({
  api = window.electronAPI?.inferencePlayground,
}: { api?: InferencePlaygroundApi }) {
  const { providers, activeProviderId, activeModelId } = useShell().sources;
  const [selection, setSelection] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [defaultLimit] = usePlaygroundOutputLimit();
  const [limitOverride, setLimitOverride] = useState<string | null>(null);
  const [result, setResult] = useState<InferencePlaygroundResult | null>(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const active = useRef<ActiveRun | null>(null);
  const choices = useMemo(() => providers
    .filter((source) => (source.protocol ?? 'openai-chat') === 'openai-chat' && playgroundEndpoint(source.baseUrl))
    .map((source) => ({
      source,
      models: source.models.map((model) => ({
        model,
        sourceId: source.id,
        key: modelKey(source.id, model.id),
      })),
    }))
    .filter((group) => group.models.length > 0), [providers]);
  const models = choices.flatMap((group) => group.models);
  const selected = selection === null
    ? models.find((choice) => choice.key === modelKey(activeProviderId, activeModelId)) ?? models[0]
    : models.find((choice) => choice.key === selection);
  const context = selected?.model.maxEvaluatedTokens ?? selected?.model.contextWindow;
  const bytes = useMemo(() => new TextEncoder().encode(prompt).byteLength, [prompt]);
  const limit = limitOverride ?? String(defaultLimit);
  const maxTokens = Number(limit);
  const validLimit = isPlaygroundOutputLimit(maxTokens);
  const canRun = Boolean(api && selected && bytes > 0 && bytes <= MAX_PLAYGROUND_PROMPT_BYTES && validLimit && !running);

  useEffect(() => () => {
    const run = active.current;
    active.current = null;
    if (run) void api?.stop(run.id).catch(() => {});
  }, [api]);

  const run = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canRun || !api || !selected || active.current) return;
    const current = { id: crypto.randomUUID(), stopping: false };
    active.current = current;
    setSelection(selected.key);
    setRunning(true);
    setStopping(false);
    setStatus('');
    setError('');
    setResult(null);
    try {
      const completion = await api.run(current.id, {
        providerId: selected.sourceId, modelId: selected.model.id, prompt, maxTokens,
      });
      if (active.current !== current) return;
      if (current.stopping) setStatus('Run stopped.');
      else setResult(completion);
    } catch (failure) {
      if (active.current !== current) return;
      if (current.stopping) setStatus('Run stopped.');
      else setError(failure instanceof Error ? failure.message : 'The inference request failed.');
    } finally {
      if (active.current === current) {
        active.current = null;
        setRunning(false);
        setStopping(false);
      }
    }
  };

  const stop = async () => {
    const current = active.current;
    if (!api || !current || current.stopping) return;
    current.stopping = true;
    setStopping(true);
    try {
      if (await api.stop(current.id) || active.current !== current) return;
      current.stopping = false;
      setStopping(false);
    } catch (failure) {
      if (active.current !== current) return;
      current.stopping = false;
      setStopping(false);
      setError(failure instanceof Error ? failure.message : 'Could not stop the run.');
    }
  };

  const copy = async () => {
    if (!result?.text) return;
    try {
      await navigator.clipboard.writeText(result.text);
      setStatus('Completion copied.');
    } catch {
      setError('Could not copy the completion.');
    }
  };

  return (
    <form aria-label="Inference Playground" onSubmit={(event) => void run(event)} className="inference-playground flex h-full min-h-0 min-w-0 flex-col overflow-auto bg-surface text-ink">
      <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-line bg-surface-2 px-4 py-3">
        <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5">
          <span className={label}>Model</span>
          <select className={control} value={selected?.key ?? ''} disabled={!choices.length || running}
            onChange={(event) => setSelection(event.target.value)}>
            {!selected && <option value="" disabled>{choices.length ? 'Choose a model' : 'No eligible local models'}</option>}
            {choices.map(({ source, models: options }) => <optgroup key={source.id} label={source.name}>
              {options.map(({ model, key }) => <option key={key} value={key}>
                {model.name || model.id}{model.hidden ? ' · hidden in chat' : ''}
              </option>)}
            </optgroup>)}
          </select>
        </label>
        <label className="flex w-28 shrink-0 flex-col gap-1.5">
          <span className={label}>Max output tokens</span>
          <input type="number" min={1} max={MAX_PLAYGROUND_OUTPUT_TOKENS} step={1} className={control}
            aria-invalid={!validLimit} value={limit} disabled={running} onChange={(event) => setLimitOverride(event.target.value)} />
        </label>
        {running
          ? <button type="button" onClick={() => void stop()} disabled={stopping} className={button}><Square size={13} />{stopping ? 'Stopping…' : 'Stop'}</button>
          : <button type="submit" disabled={!canRun} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-on-primary hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40"><Play size={13} />Run</button>}
        {!validLimit && <p role="alert" className="w-full text-xs text-danger">Use a whole output limit between 1 and {MAX_PLAYGROUND_OUTPUT_TOKENS}.</p>}
      </div>
      {!api && <p role="alert" className="border-b border-line px-4 py-2 text-xs text-danger">The desktop bridge is unavailable.</p>}
      {api && !choices.length && <p className="border-b border-line px-4 py-2 text-xs text-ink-2">Add a local Chat Completions source and model in the Model Library.</p>}
      <div className="inference-playground-panes grow">
        <div className="flex min-w-0 flex-col border-line p-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <label htmlFor="inference-playground-prompt" className="text-xs font-semibold">Prompt</label>
            <p className={`text-[11px] ${bytes > MAX_PLAYGROUND_PROMPT_BYTES ? 'text-danger' : 'text-ink-2'}`}>
              {formatNumber(bytes)} bytes{context ? ` · ${formatNumber(context)} advertised context` : ''}
            </p>
          </div>
          <textarea id="inference-playground-prompt" aria-label="Prompt" aria-invalid={bytes > MAX_PLAYGROUND_PROMPT_BYTES} value={prompt}
            onChange={(event) => setPrompt(event.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off"
            placeholder="Enter the text to send verbatim…" className={`${control} min-h-32 flex-1 resize-y font-mono text-sm leading-6`} />
          <p className="mt-2 text-[11px] text-ink-2">The text is sent as a single user message.</p>
          {bytes > MAX_PLAYGROUND_PROMPT_BYTES && <p role="alert" className="mt-1 text-xs text-danger">Use at most {formatNumber(MAX_PLAYGROUND_PROMPT_BYTES)} bytes.</p>}
        </div>
        <div className="flex min-w-0 flex-col p-4">
          <div className="mb-2 flex min-h-5 items-center justify-between gap-2">
            <h3 className="text-xs font-semibold">Completion</h3>
            {result?.text && <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] text-ink-2 hover:bg-surface-3 focus-visible:outline focus-visible:outline-primary"><Clipboard size={12} />Copy</button>}
          </div>
          {result?.text
            ? <pre aria-label="Completion" tabIndex={0} className="min-h-32 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface-0 p-3 font-mono text-sm leading-6 focus-visible:outline focus-visible:outline-primary">{result.text}</pre>
            : <div className="grid min-h-32 flex-1 place-items-center rounded-md border border-line bg-surface-0 px-3 text-center text-xs text-ink-2">
              {running ? <span role="status">{stopping ? 'Stopping inference…' : 'Waiting for the model…'}</span> : result ? 'The model returned an empty completion.' : 'Run a prompt to see the result.'}
            </div>}
          {result && <dl aria-label="Completion metrics" className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
            <div className="min-w-0"><dt className="text-ink-3">Returned model</dt><dd title={result.model} className="truncate">{result.model}</dd></div>
            <div><dt className="text-ink-3">Elapsed</dt><dd>{formatElapsed(result.elapsedMs)}</dd></div>
            {typeof result.promptTokens === 'number' && <div><dt className="text-ink-3">Prompt tokens</dt><dd>{formatNumber(result.promptTokens)}</dd></div>}
            {typeof result.completionTokens === 'number' && <div><dt className="text-ink-3">Completion tokens</dt><dd>{formatNumber(result.completionTokens)}</dd></div>}
            {result.finishReason && <div><dt className="text-ink-3">Finish reason</dt><dd>{result.finishReason}</dd></div>}
          </dl>}
          {status && <p role="status" className="mt-2 text-xs text-ink-2">{status}</p>}
          {error && <p role="alert" className="mt-2 break-words text-xs text-danger">{error}</p>}
        </div>
      </div>
    </form>
  );
}

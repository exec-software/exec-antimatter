import { useState } from 'react';
import { INFERENCE_PLAYGROUND_WINDOW_ID, MAX_PLAYGROUND_OUTPUT_TOKENS } from '../../../../src/api/inferencePlayground';
import { usePluginPreference } from '../host';

export const PLAYGROUND_SETTINGS_ID = 'inference-playground.defaults';
const DEFAULT_OUTPUT_LIMIT = 64;

export function isPlaygroundOutputLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_PLAYGROUND_OUTPUT_TOKENS;
}

const normalizeOutputLimit = (value: unknown): number => isPlaygroundOutputLimit(value) ? value : DEFAULT_OUTPUT_LIMIT;

export function usePlaygroundOutputLimit() {
  return usePluginPreference(INFERENCE_PLAYGROUND_WINDOW_ID, 'defaultOutputLimit', DEFAULT_OUTPUT_LIMIT, normalizeOutputLimit);
}

export function InferencePlaygroundSettings() {
  const [savedLimit, saveLimit] = usePlaygroundOutputLimit();
  const [draft, setDraft] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);
  const limit = Number(draft ?? savedLimit);
  const valid = isPlaygroundOutputLimit(limit);

  return <form className="space-y-2" onSubmit={(event) => {
    event.preventDefault();
    if (!valid) return;
    try {
      saveLimit(limit);
      setDraft(null);
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }}>
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-2">
        Default max output tokens
        <input type="number" min={1} max={MAX_PLAYGROUND_OUTPUT_TOKENS} step={1} required aria-invalid={!valid}
          value={draft ?? savedLimit} onChange={(event) => { setDraft(event.target.value); setSaveError(false); }}
          className="w-32 rounded-md border border-line bg-surface-0 px-2.5 py-2 text-xs text-ink focus-visible:border-primary focus-visible:outline-none" />
      </label>
      <button type="submit" disabled={!valid || limit === savedLimit}
        className="rounded-md border border-line px-3 py-2 text-xs font-medium text-ink hover:bg-surface-3 disabled:opacity-50">
        Save
      </button>
    </div>
    {!valid && <p role="alert" className="text-xs text-danger">Use a whole number between 1 and {MAX_PLAYGROUND_OUTPUT_TOKENS}.</p>}
    {saveError && <p role="alert" className="text-xs text-danger">Could not save the Playground default. Try again.</p>}
  </form>;
}

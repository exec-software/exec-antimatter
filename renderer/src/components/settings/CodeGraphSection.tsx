import { useEffect, useState } from 'react';
import { Waypoints } from 'lucide-react';
import { announceDeveloperSettings } from '../../lib/developerSettingsChanged';
import type { CodeGraphSettings } from '../../types';

const FALLBACK: CodeGraphSettings = { enabled: false };

const STALE_BUILD =
  'This copy of Antimatter is running an older main process, which has no such setting — so there is nothing ' +
  'here to turn on yet. Restart Antimatter and it will appear.';

/**
 * Experimental code graph.
 *
 * Sits with the other switches about what this machine lets Antimatter write, not on the
 * Developer page, for the same reason file history does: the question it asks is where data goes,
 * not how a turn is run.
 *
 * It reads and writes the setting itself rather than taking it as a prop, so Settings does not
 * have to thread developer state through for one checkbox.
 */
export function CodeGraphSection() {
  const [value, setValue] = useState<CodeGraphSettings | null>(null);
  const [error, setError] = useState('');

  /** A main process that predates the setting answers without the field; say so, do not grey out. */
  const settled = (stored: { codeGraph?: CodeGraphSettings }): boolean => {
    if (stored.codeGraph) {
      setValue(stored.codeGraph);
      return true;
    }
    setValue(null);
    setError(STALE_BUILD);
    return false;
  };

  useEffect(() => {
    let cancelled = false;
    window.electronAPI.developer
      .get()
      .then((stored) => {
        if (!cancelled) settled(stored);
      })
      .catch((cause) => {
        if (cancelled) return;
        console.error('Could not read the code-graph setting:', cause);
        setError('Could not read this setting. It is unchanged.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const apply = (next: CodeGraphSettings) => {
    setValue(next);
    setError('');
    void window.electronAPI.developer
      .get()
      .then((stored) => window.electronAPI.developer.set({ ...stored, codeGraph: next }))
      .then((stored) => {
        const ok = settled(stored);
        announceDeveloperSettings();
        return ok;
      })
      .catch((cause) => {
        console.error('Could not save the code-graph setting:', cause);
        setError('Could not save that. It is unchanged.');
      });
  };

  const current = value ?? FALLBACK;

  return (
    <section className="mb-6">
      <h3 className="text-sm font-medium text-ink">Code graph</h3>
      <p className="mb-3 mt-1 text-xs leading-5 text-ink-3">
        Whether the model can ask where a symbol is defined and what reaches it, instead of searching the text of
        every file for its name.
      </p>
      <div className="rounded-lg border border-line bg-surface-2 p-3">
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            checked={current.enabled}
            disabled={!value}
            onChange={(event) => apply({ ...current, enabled: event.target.checked })}
            className="mt-1 accent-[rgb(var(--color-primary))]"
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
              <Waypoints size={14} className="text-primary" aria-hidden="true" />
              Index this workspace&rsquo;s code
              <span className="rounded-full bg-warning-bg px-1.5 py-0.5 text-[10px] font-normal text-warning">
                experimental
              </span>
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-ink-2">
              Antimatter extracts the definitions, calls and imports of every TypeScript file into{' '}
              <code>.antimatter/codegraph</code>, and gives the model <code>explore_code</code>: one call that
              returns a definition&rsquo;s own source, everything that calls it, what it calls, and which files
              import it. The index is brought level with your working tree at the moment it is asked, so it answers
              about the file you just edited rather than the last one you committed.
            </span>
            <span className="mt-1.5 block text-xs leading-relaxed text-ink-3">
              Two things worth knowing. The index runs to{' '}
              <strong className="font-medium text-ink-2">several times the size of the source</strong> it covers,
              in a directory that ignores itself in git; turning this off deletes it, and nothing is lost, because
              all of it was extracted from your own files. And it resolves names{' '}
              <strong className="font-medium text-ink-2">without a type checker</strong> — a call is matched by the
              importing file&rsquo;s own imports, so each answer says how it was resolved and an unresolved call is
              labelled rather than guessed.
            </span>
          </span>
        </label>
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </section>
  );
}

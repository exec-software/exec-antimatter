import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Moon, Sun } from 'lucide-react';
import { DEFAULT_APPEARANCE, type AppearanceSettings } from '../../../../src/api/appearance';
import { getAppearance, saveAppearance, subscribeAppearance } from '../../appearance';
import { ACCENT_PRESETS, paletteFor } from '../../theme';

function ThemePreview({ theme, accent }: { theme: AppearanceSettings['theme']; accent: string }) {
  const p = paletteFor({ theme, secondaryAccent: accent });
  return <span aria-hidden="true" className="flex h-24 overflow-hidden rounded-md border" style={{ background: p.surface, borderColor: p.line }}>
    <span className="flex w-1/4 flex-col gap-2 border-r p-2.5" style={{ background: p.surface2, borderColor: p.line }}>
      <span className="mb-1 h-1.5 w-4 rounded-sm" style={{ background: p.primary }} />
      {[0, 1, 2].map((i) => <span key={i} className="h-1 rounded-sm" style={{ background: p.line, width: i === 1 ? '70%' : '90%' }} />)}
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-2 p-3">
      <span className="ml-auto h-3 w-1/2 rounded-sm" style={{ background: p.surface3 }} />
      <span className="h-1 w-3/4 rounded-sm" style={{ background: p.ink2 }} />
      <span className="h-1 w-1/2 rounded-sm" style={{ background: p.accent }} />
      <span className="mt-auto flex h-4 items-center justify-end rounded-sm border px-1" style={{ borderColor: p.line, background: p.surface2 }}>
        <span className="h-2 w-2 rounded-sm" style={{ background: p.primary }} />
      </span>
    </span>
  </span>;
}

export function AppearancePanel() {
  const settings = useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance);
  const [draft, setDraft] = useState(settings.secondaryAccent);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const saving = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setDraft(settings.secondaryAccent); }, [settings.secondaryAccent]);
  const valid = /^#[\da-f]{6}$/i.test(draft);

  async function update(patch: Partial<AppearanceSettings>) {
    if (saving.current) return;
    saving.current = true; setPending(true); setError(''); setNotice('');
    try {
      const saved = await saveAppearance(patch);
      if (alive.current) {
        if (patch.secondaryAccent !== undefined) setDraft(saved.secondaryAccent);
        setNotice('Appearance saved.');
      }
    } catch {
      if (alive.current) setError('Could not save appearance. Your previous settings are unchanged. Please try again.');
    } finally {
      saving.current = false;
      if (alive.current) setPending(false);
    }
  }

  return <section aria-labelledby="appearance-title" className="mb-7 border-b border-line pb-6">
    <h3 id="appearance-title" className="text-sm font-medium text-ink">Appearance</h3>
    <p className="mt-1 text-xs leading-5 text-ink-2">The same flat Antimatter workspace, in dark or light. Changes apply across your desktop app.</p>
    <fieldset disabled={pending} className="mt-4">
      <legend className="mb-2 text-xs font-medium text-ink">Theme</legend>
      <div className="grid max-w-lg grid-cols-2 gap-3">
        {(['dark', 'light'] as const).map((theme) => {
          const Icon = theme === 'dark' ? Moon : Sun;
          const label = theme === 'dark' ? 'Dark' : 'Light';
          return <label key={theme} className={`relative min-w-0 ${pending ? 'cursor-wait' : 'cursor-pointer'}`}>
            <input className="peer sr-only" type="radio" name="appearance-theme" value={theme} aria-label={`${label} theme`}
              checked={settings.theme === theme} onChange={() => void update({ theme })} />
            <span className={`block rounded-lg border p-2 transition peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface ${settings.theme === theme ? 'border-primary' : 'border-line hover:border-ink-3'}`}>
              <ThemePreview theme={theme} accent={settings.secondaryAccent} />
              <span className="mt-2 flex flex-wrap items-center gap-1.5 px-1 text-xs text-ink"><Icon size={13} />{label}
                {theme === 'dark' && <span className="text-[10px] text-ink-2">Default</span>}
                {settings.theme === theme && <Check size={13} className="ml-auto text-primary" />}
              </span>
            </span>
          </label>;
        })}
      </div>
    </fieldset>
    <fieldset disabled={pending} className="mt-5">
      <legend className="text-xs font-medium text-ink">Secondary accent</legend>
      <p id="accent-help" className="mt-1 max-w-lg text-xs leading-5 text-ink-2">Personalize highlights and activity details. Orange stays the primary action color; the accent tone adapts for contrast.</p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Accent presets">
        {ACCENT_PRESETS.map((preset) => <button key={preset.color} type="button" aria-pressed={settings.secondaryAccent === preset.color}
          onClick={() => void update({ secondaryAccent: preset.color })}
          className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${settings.secondaryAccent === preset.color ? 'border-accent bg-accent/10' : 'border-line hover:bg-surface-2'}`}>
          <span aria-hidden="true" className="h-3 w-3 rounded-full border border-black/10" style={{ background: paletteFor({ ...settings, secondaryAccent: preset.color }).accent }} />{preset.name}
        </button>)}
      </div>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (valid) void update({ secondaryAccent: draft.toLowerCase() }); }}>
        <label className="flex flex-col gap-1 text-[11px] text-ink-2">Custom color
          <input type="color" aria-label="Custom accent color" value={valid ? draft : settings.secondaryAccent} onChange={(event) => { setDraft(event.target.value); setError(''); setNotice(''); }}
            className="h-8 w-9 cursor-pointer rounded border border-line bg-surface-2 p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-ink-2">Hex value
          <input type="text" aria-label="Accent hex value" aria-describedby="accent-help accent-validation" aria-invalid={!valid}
            value={draft} spellCheck={false} maxLength={7} onChange={(event) => { setDraft(event.target.value); setError(''); setNotice(''); }}
            className="h-8 w-24 rounded border border-line bg-surface-2 px-2 font-mono text-xs text-ink focus:border-primary focus:outline-none" />
        </label>
        <button type="submit" disabled={!valid || draft.toLowerCase() === settings.secondaryAccent}
          className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-on-primary hover:bg-primary-strong disabled:cursor-default disabled:opacity-40">Apply color</button>
      </form>
      {!valid && <p id="accent-validation" className="mt-2 text-xs text-danger">Use a six-digit hex color, for example #33b7a6.</p>}
    </fieldset>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button type="button" disabled={pending || (settings.theme === DEFAULT_APPEARANCE.theme && settings.secondaryAccent === DEFAULT_APPEARANCE.secondaryAccent && draft === DEFAULT_APPEARANCE.secondaryAccent)}
        onClick={() => void update(DEFAULT_APPEARANCE)}
        className="rounded text-[11px] text-ink-2 underline decoration-line underline-offset-4 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default disabled:opacity-40">Reset to dark & teal</button>
      <p role="status" className="text-[11px] text-ink-2">{pending ? 'Saving appearance…' : notice}</p>
    </div>
    {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
  </section>;
}

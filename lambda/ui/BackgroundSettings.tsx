/**
 * Choosing a background.
 *
 * Scope: application, in placement only -- it sits in the bar's settings menu because that is
 * where settings are today. LAM-0005 says this belongs in a docked pane that the focused card
 * can take over, and when that exists this moves there unchanged.
 */
import { useState } from 'react';
import {
  BACKGROUND_PRESETS, type BackgroundChoice, type BackgroundTreatment,
} from '../../src/api/lambdaBackground';
import { announceBackground, backgroundApi, useBackground } from './Background';

function Row({ active, onClick, title, hint }: {
  active: boolean; onClick(): void; title: string; hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="block w-full py-1 text-left hover:text-[rgb(var(--lam-accent))]"
      style={{ color: active ? 'rgb(var(--lam-accent))' : undefined }}
    >
      <span className="lam-ink" style={{ color: active ? 'inherit' : undefined }}>{title}</span>
      {hint && <span className="block text-[10px] lam-dim">{hint}</span>}
    </button>
  );
}

export function BackgroundSettings() {
  const choice = useBackground();
  const [error, setError] = useState('');
  const api = backgroundApi();

  const apply = async (run: () => Promise<BackgroundChoice | null | undefined>) => {
    setError('');
    try {
      const next = await run();
      if (next) announceBackground(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That did not work.');
    }
  };

  if (!api) {
    return <p className="py-1 text-[10px] lam-dim">Backgrounds need the desktop application.</p>;
  }

  const treatment = (next: BackgroundTreatment) =>
    void apply(() => api.set({ treatment: next }));

  return (
    <div>
      <Row
        active={choice.source === 'none'}
        title="None"
        onClick={() => void apply(() => api.clear())}
      />
      <Row
        active={choice.source === 'image'}
        title={choice.source === 'image' && choice.name ? choice.name : 'An image\u2026'}
        hint="Your own picture. Copied in, so moving the file will not break it."
        onClick={() => void apply(() => api.choose('image'))}
      />
      <Row
        active={choice.source === 'video'}
        title={choice.source === 'video' && choice.name ? choice.name : 'A video\u2026'}
        hint="Looped, silent."
        onClick={() => void apply(() => api.choose('video'))}
      />
      {BACKGROUND_PRESETS.map((preset) => (
        <Row
          key={preset.id}
          active={choice.source === 'web' && choice.url.startsWith(preset.url)}
          title={preset.name}
          hint="A live page, running. It never takes the pointer."
          onClick={() => void apply(() => api.set({
            source: 'web', url: preset.url, name: preset.name, dim: preset.dim,
          }))}
        />
      ))}

      <p className="mb-1 mt-3 text-[9px] uppercase lam-dim" style={{ letterSpacing: '0.16em' }}>
        Display
      </p>
      <Row active={choice.treatment === 'none'} title="Flat" onClick={() => treatment('none')} />
      <Row
        active={choice.treatment === 'crt'}
        title="Vintage CRT"
        hint="Scan lines and phosphor, over whatever is behind."
        onClick={() => treatment('crt')}
      />

      {choice.source !== 'none' && (
        <label className="mt-2 flex items-center gap-2 text-[10px] lam-dim">
          held back
          <input
            type="range"
            min={0}
            max={0.9}
            step={0.05}
            value={choice.dim}
            className="flex-1"
            onChange={(event) => void apply(() => api.set({ dim: Number(event.target.value) }))}
          />
        </label>
      )}
      {error && <p role="alert" className="mt-1 text-[10px]" style={{ color: 'rgb(var(--lam-accent))' }}>{error}</p>}
    </div>
  );
}

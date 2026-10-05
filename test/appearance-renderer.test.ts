import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { colors } from '../vendor/displacer/tokens/index';
import { DEFAULT_APPEARANCE, type AppearanceAPI, type AppearanceSettings } from '../src/api/appearance';
import { ACCENT_PRESETS, contrastRatio, paletteFor, themeVariables } from '../renderer/src/theme';
import { getAppearance, initializeAppearance, saveAppearance, subscribeAppearance } from '../renderer/src/appearance';
import { AppearancePanel } from '../renderer/src/components/settings/AppearancePanel';
import { AgentGlyph, agentColor } from '../renderer/src/components/chat/AgentGlyph';

test('dark and light use Clay neutral surfaces with the selected accent for every primary action', () => {
  const dark = paletteFor(DEFAULT_APPEARANCE);
  assert.equal(dark.surface, colors.clay.bg.page);
  assert.equal(dark.primary, dark.accent);
  assert.equal(dark.accent, colors.clay.accent.default);
  assert.equal(dark.accentStrong, colors.clay.accent.hover);
  const light = paletteFor({ ...DEFAULT_APPEARANCE, theme: 'light' });
  assert.equal(light.surface, '#f6f5f2');
  assert.notEqual(light.primary, colors.light.primary.default, 'do not reuse the unrelated library light brand');
  assert.notEqual(light.accent, dark.accent, 'light needs a darker tone of the chosen hue');
  for (const background of [light.surface, light.surface2, light.surface3, light.surface0, light.raised]) {
    for (const color of [light.ink, light.ink2, light.ink3, light.primary, light.primaryStrong, light.accent, light.accentStrong]) {
      assert.ok(contrastRatio(color, background) >= 4.5, `${color} on ${background}`);
    }
  }
});

test('presets and extreme custom accents recolor primary actions while preserving readable status colors', () => {
  for (const theme of ['dark', 'light'] as const) {
    const base = paletteFor({ ...DEFAULT_APPEARANCE, theme });
    for (const secondaryAccent of [...ACCENT_PRESETS.map((p) => p.color), '#000000', '#ffffff', '#eeeeee', '#333333', '#ff0000', '#0000ff', '#00ff00', '#ffff00']) {
      const p = paletteFor({ theme, secondaryAccent });
      for (const bg of [p.surface, p.surface2, p.surface3, p.surface0, p.raised]) {
        assert.ok(contrastRatio(p.accent, bg) >= 4.5, `${theme} ${secondaryAccent} on ${bg}`);
        assert.ok(contrastRatio(p.accentStrong, bg) >= 4.5);
      }
      for (const key of ['danger', 'success', 'warning', 'info', 'onDanger'] as const) assert.equal(p[key], base[key]);
      assert.equal(p.primary, p.accent);
      assert.equal(p.primaryStrong, p.accentStrong);
      assert.equal(p.onPrimary, p.onAccent);
      assert.ok(contrastRatio(p.onAccent, p.accent) >= 4.5);
      for (const color of [p.primary, p.primaryStrong]) assert.ok(contrastRatio(p.onPrimary, color) >= 4.5);
      assert.ok(contrastRatio(p.onDanger, p.danger) >= 4.5);
    }
  }
});

test('Displacer, Tailwind and auxiliary-window aliases agree and accept only normalized colors', () => {
  const values = themeVariables({ theme: 'light', secondaryAccent: 'url(https://example.invalid)' });
  assert.deepEqual(values, themeVariables({ ...DEFAULT_APPEARANCE, theme: 'light' }));
  assert.equal(values['--accent'], values['--color-accent']);
  assert.equal(values['--surface'], values['--color-surface']);
  assert.equal(values['--primary'], values['--color-accent']);
  assert.equal(values['--color-primary-strong'], values['--color-accent-strong']);
  assert.equal(values['--ds-primary'], values['--ds-accent']);
  for (const [key, value] of Object.entries(values)) assert.match(value, key.startsWith('--ds-') ? /^#[0-9a-f]{6}$/ : /^\d+ \d+ \d+$/);
});

function renderer(t: { after(fn: () => void): void }) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const values = new Map<string, string>();
  const root = { style: { colorScheme: '', setProperty: (key: string, value: string) => values.set(key, value) }, dataset: {} as Record<string, string> };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: root } });
  let settings: AppearanceSettings = { ...DEFAULT_APPEARANCE };
  let fail = false;
  let listener: ((next: AppearanceSettings) => void) | undefined;
  let removed = 0;
  const api: AppearanceAPI = {
    initial: settings,
    get: async () => settings,
    update: async (patch) => { if (fail) throw new Error('disk full'); settings = { ...settings, ...patch }; listener?.(settings); return settings; },
    onChanged: (next) => { listener = next; return () => { listener = undefined; removed++; }; },
  };
  const initialize = () => initializeAppearance(api);
  const cleanup = initialize();
  t.after(() => { cleanup(); if (before) Object.defineProperty(globalThis, 'document', before); else Reflect.deleteProperty(globalThis, 'document'); });
  return { root, values, api, cleanup, initialize, get removed() { return removed; }, fail: () => { fail = true; }, emit: (next: AppearanceSettings) => { settings = next; listener?.(next); } };
}

test('first paint, live events, durable saves and cleanup use the same palette', async (t) => {
  const box = renderer(t);
  assert.equal(box.root.dataset.theme, 'dark');
  const seen: string[] = [];
  const unsubscribe = subscribeAppearance((next) => seen.push(next.theme));
  t.after(unsubscribe);
  await saveAppearance({ theme: 'light', secondaryAccent: '#aa8cf4' });
  assert.equal(box.root.style.colorScheme, 'light');
  assert.equal(box.root.dataset.dsTheme, 'clay-light');
  assert.equal(box.values.get('--color-accent'), themeVariables(getAppearance())['--color-accent']);
  assert.deepEqual(seen, ['light']);
  box.cleanup();
  assert.equal(box.removed, 1);
  box.emit({ ...DEFAULT_APPEARANCE });
  assert.equal(getAppearance().theme, 'light');
  await assert.rejects(saveAppearance({ theme: 'dark' }), /unavailable/);
});

test('failed saves preserve the displayed and persisted preference', async (t) => {
  const box = renderer(t);
  box.emit({ theme: 'light', secondaryAccent: '#aa8cf4' });
  const before = getAppearance();
  box.fail();
  await assert.rejects(saveAppearance({ theme: 'dark' }), /disk full/);
  assert.deepEqual(getAppearance(), before);
  assert.equal(box.root.dataset.theme, 'light');
});

test('agent identity hues adapt to light surfaces without changing their dark marks', (t) => {
  const box = renderer(t);
  for (let index = 0; index < 8; index++) {
    const agentId = `agent-${index}`;
    const dark = renderToStaticMarkup(createElement(AgentGlyph, { agentId }));
    assert.ok(dark.includes(`color:${agentColor(agentId)};`));
  }
  box.emit({ ...DEFAULT_APPEARANCE, theme: 'light' });
  for (let index = 0; index < 8; index++) {
    const agentId = `agent-${index}`;
    const light = renderToStaticMarkup(createElement(AgentGlyph, { agentId }));
    const expected = paletteFor({ theme: 'light', secondaryAccent: agentColor(agentId) });
    assert.ok(light.includes(`color:${expected.accent};`));
    assert.ok(contrastRatio(expected.accent, expected.surface3) >= 4.5);
  }
});

test('a late startup read or older save reply cannot overwrite a newer live event', async (t) => {
  const box = renderer(t);
  let resolveRead!: (next: AppearanceSettings) => void;
  box.api.get = () => new Promise((resolve) => { resolveRead = resolve; });
  const cleanup = box.initialize(); t.after(cleanup);
  const light = { theme: 'light', secondaryAccent: '#aa8cf4' } as const;
  box.emit(light);
  resolveRead({ ...DEFAULT_APPEARANCE });
  await Promise.resolve();
  assert.deepEqual(getAppearance(), light);
  let resolveSave!: (next: AppearanceSettings) => void;
  box.api.update = () => new Promise((resolve) => { resolveSave = resolve; });
  const saving = saveAppearance({ theme: 'dark' });
  box.emit({ ...light, secondaryAccent: '#dba844' });
  resolveSave({ ...DEFAULT_APPEARANCE });
  await saving;
  assert.deepEqual(getAppearance(), { ...light, secondaryAccent: '#dba844' });
});

test('appearance settings are discoverable, labelled, and default to dark without system-theme inference', () => {
  const cleanup = initializeAppearance();
  try {
    const html = renderToStaticMarkup(createElement(AppearancePanel));
    assert.match(html, /Appearance/);
    assert.match(html, /aria-label="Dark theme"[^>]*checked=""/);
    assert.match(html, /aria-label="Light theme"/);
    assert.match(html, /Accent color/);
    assert.match(html, /aria-label="Accent hex value"/);
    assert.match(html, /Reset to dark &amp; teal/);
    assert.doesNotMatch(html, /System theme/);
  } finally { cleanup(); }
});

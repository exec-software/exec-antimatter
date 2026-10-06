import { colors } from '../../vendor/displacer/tokens/index.js';
import { normalizeAppearance, type AppearanceSettings } from '../../src/api/appearance';

/** Antimatter's light interpretation of Displacer's Clay roles, not its unrelated Gruvbox light. */
export interface ThemePalette {
  surface: string; surface2: string; surface3: string; surface0: string; raised: string;
  line: string; lineSoft: string; ink: string; ink2: string; ink3: string;
  primary: string; primaryStrong: string; onPrimary: string;
  accent: string; accentStrong: string; onAccent: string;
  danger: string; onDanger: string; success: string; warning: string; info: string;
}

export const ACCENT_PRESETS = [
  { name: 'Classic orange', color: colors.clay.primary.default },
  { name: 'Reactor teal', color: '#33b7a6' },
  { name: 'Cobalt', color: '#629cf5' },
  { name: 'Violet', color: '#aa8cf4' },
  { name: 'Rose', color: '#e887a7' },
  { name: 'Amber', color: '#dba844' },
] as const;

export function rgb(hex: string): [number, number, number] {
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error('Expected a six-digit hex color.');
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [number, number, number];
}
export const triplet = (hex: string): string => rgb(hex).join(' ');
const mix = (hex: string, target: string, amount: number) => {
  const other = rgb(target);
  return '#' + rgb(hex).map((part, index) => Math.round(part + (other[index] - part) * amount).toString(16).padStart(2, '0')).join('');
};
const luminance = (hex: string) => rgb(hex).map((part) => {
  const s = part / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}).reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
export function contrastRatio(first: string, second: string): number {
  const [a, b] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

/** Keep the chosen hue, adjusting its tone only when text/icons would disappear on the surface. */
function readableAccent(seed: string, backgrounds: string[], light: boolean): string {
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(seed, light ? '#000000' : '#ffffff', step / 100);
    if (backgrounds.every((background) => contrastRatio(candidate, background) >= 4.5
      && contrastRatio(candidate, mix(background, candidate, 0.1)) >= 4.5)) return candidate;
  }
  return light ? '#000000' : '#ffffff';
}

export function paletteFor(input: AppearanceSettings): ThemePalette {
  const settings = normalizeAppearance(input);
  const clay = colors.clay;
  const light = settings.theme === 'light';
  const base = light ? {
    surface: '#f6f5f2', surface2: '#fdfcf9', surface3: '#e9e7e2', surface0: '#f0eee9', raised: '#ffffff',
    line: '#d2cec6', lineSoft: '#e5e1da', ink: '#292723', ink2: '#615c55', ink3: '#6b645b',
    danger: '#b63838', success: '#337146', warning: '#84600c', info: '#3266a0',
  } : {
    surface: clay.bg.page, surface2: clay.bg.surface, surface3: clay.bg['surface-alt'], surface0: clay.fg.inverse, raised: clay.bg.raised,
    line: clay.border.default, lineSoft: clay.border.muted, ink: clay.fg.default, ink2: clay.fg.muted, ink3: clay.fg.subtle,
    danger: clay.semantic.error, success: clay.semantic.success, warning: clay.semantic.warning, info: clay.semantic.info,
  };
  const backgrounds = [base.surface, base.surface2, base.surface3, base.surface0, base.raised];
  const accent = readableAccent(settings.secondaryAccent, backgrounds, light);
  const accentStrong = !light && settings.secondaryAccent === clay.accent.default ? clay.accent.hover
    : readableAccent(mix(accent, light ? '#000000' : '#ffffff', 0.16), backgrounds, light);
  const onAccent = contrastRatio(accent, '#ffffff') > contrastRatio(accent, '#0f0f0f') ? '#ffffff' : '#0f0f0f';
  const onDanger = contrastRatio(base.danger, '#ffffff') > contrastRatio(base.danger, '#0f0f0f') ? '#ffffff' : '#0f0f0f';
  return { ...base, primary: accent, primaryStrong: accentStrong, onPrimary: onAccent, accent, accentStrong, onAccent, onDanger };
}

/** One palette drives Displacer roles, Tailwind aliases and the standalone About/avatar windows. */
export function themeVariables(settings: AppearanceSettings): Record<string, string> {
  const p = paletteFor(settings);
  const aliases: Record<string, string> = {
    surface: p.surface, 'surface-2': p.surface2, 'surface-3': p.surface3, 'surface-0': p.surface0,
    line: p.line, 'line-soft': p.lineSoft, ink: p.ink, 'ink-2': p.ink2, 'ink-3': p.ink3,
    primary: p.primary, 'primary-strong': p.primaryStrong, 'on-primary': p.onPrimary,
    accent: p.accent, 'accent-strong': p.accentStrong, 'on-accent': p.onAccent,
    danger: p.danger, 'on-danger': p.onDanger, success: p.success, warning: p.warning, info: p.info,
  };
  const values: Record<string, string> = {
    '--ds-bg-page': p.surface, '--ds-bg-surface': p.surface2, '--ds-bg-surface-alt': p.surface3, '--ds-bg-raised': p.raised,
    '--ds-fg-default': p.ink, '--ds-fg-muted': p.ink2, '--ds-fg-subtle': p.ink3, '--ds-fg-inverse': p.surface0,
    '--ds-border': p.line, '--ds-border-muted': p.lineSoft, '--ds-border-focus': p.primary,
    '--ds-primary': p.primary, '--ds-primary-hover': p.primaryStrong, '--ds-accent': p.accent, '--ds-accent-hover': p.accentStrong,
    '--ds-success': p.success, '--ds-warning': p.warning, '--ds-error': p.danger, '--ds-info': p.info,
  };
  for (const [name, value] of Object.entries(aliases)) {
    values[`--color-${name}`] = triplet(value);
    values[`--${name}`] = triplet(value);
  }
  return values;
}

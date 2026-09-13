import { colors, defaultTheme } from '../../vendor/displacer/tokens/index.js';

/** Tailwind's palette consumes RGB triplets; Displacer publishes canonical hex role values. */
function triplet(hex: string): string {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!match) throw new Error(`Unsupported Displacer color: ${hex}`);
  return match.slice(1).map((part) => Number.parseInt(part, 16)).join(' ');
}

/**
 * Bridges Displacer's default theme into the existing React/Tailwind shell.
 *
 * Components may use either the native `--ds-*` roles or Antimatter's historical
 * `--color-*` aliases; both now come from the library's one canonical token object.
 */
export function applyDisplacerTokens(): void {
  const theme = colors[defaultTheme];
  const root = document.documentElement;
  const values: Record<string, string> = {
    '--ds-bg-page': theme.bg.page,
    '--ds-bg-surface': theme.bg.surface,
    '--ds-bg-surface-alt': theme.bg['surface-alt'],
    '--ds-bg-raised': theme.bg.raised,
    '--ds-fg-default': theme.fg.default,
    '--ds-fg-muted': theme.fg.muted,
    '--ds-fg-subtle': theme.fg.subtle,
    '--ds-border': theme.border.default,
    '--ds-border-muted': theme.border.muted,
    '--ds-primary': theme.primary.default,
    '--ds-primary-hover': theme.primary.hover,
    '--ds-accent': theme.accent.default,
    '--ds-accent-hover': theme.accent.hover,
    '--ds-success': theme.semantic.success,
    '--ds-warning': theme.semantic.warning,
    '--ds-error': theme.semantic.error,
    '--color-surface': triplet(theme.bg.page),
    '--color-surface-2': triplet(theme.bg.surface),
    '--color-surface-3': triplet(theme.bg['surface-alt']),
    '--color-surface-0': triplet(theme.fg.inverse),
    '--color-line': triplet(theme.border.default),
    '--color-line-soft': triplet(theme.border.muted),
    '--color-ink': triplet(theme.fg.default),
    '--color-ink-2': triplet(theme.fg.muted),
    '--color-ink-3': triplet(theme.fg.subtle),
    '--color-primary': triplet(theme.primary.default),
    '--color-primary-strong': triplet(theme.primary.hover),
    '--color-accent': triplet(theme.accent.default),
    '--color-accent-strong': triplet(theme.accent.hover),
    '--color-danger': triplet(theme.semantic.error),
  };

  for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
  root.dataset.dsTheme = defaultTheme;
}

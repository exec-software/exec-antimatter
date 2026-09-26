import { DEFAULT_APPEARANCE, normalizeAppearance, type AppearanceSettings } from '../../src/api/appearance';
import { themeVariables } from './theme';

/**
 * Bridges Displacer's default theme into the existing React/Tailwind shell.
 *
 * Components may use either the native `--ds-*` roles or Antimatter's historical
 * `--color-*` aliases; both now come from the library's one canonical token object.
 */
export function applyDisplacerTokens(input: AppearanceSettings = DEFAULT_APPEARANCE): void {
  const settings = normalizeAppearance(input);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(themeVariables(settings))) root.style.setProperty(name, value);
  root.style.colorScheme = settings.theme;
  root.dataset.theme = settings.theme;
  root.dataset.dsTheme = settings.theme === 'light' ? 'clay-light' : 'clay';
}

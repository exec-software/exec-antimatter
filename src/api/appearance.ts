export type AppearanceTheme = 'dark' | 'light';

export interface AppearanceSettings {
  theme: AppearanceTheme;
  secondaryAccent: string;
}

export const DEFAULT_APPEARANCE: Readonly<AppearanceSettings> = Object.freeze({
  theme: 'dark',
  secondaryAccent: '#33b7a6',
});

export interface ReadonlyAppearanceAPI {
  /** Cached, synchronous preload snapshot, available before the renderer's first paint. */
  initial: AppearanceSettings;
  get(): Promise<AppearanceSettings>;
  onChanged(callback: (settings: AppearanceSettings) => void): () => void;
}

export interface AppearanceAPI extends ReadonlyAppearanceAPI {
  update(patch: Partial<AppearanceSettings>): Promise<AppearanceSettings>;
}

const isHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/** Disk and preload fallback only. Updates use the strict validator below. */
export function normalizeAppearance(value: unknown): AppearanceSettings {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    theme: input.theme === 'light' ? 'light' : 'dark',
    secondaryAccent: isHex(input.secondaryAccent) ? input.secondaryAccent.toLowerCase() : DEFAULT_APPEARANCE.secondaryAccent,
  };
}

/** Reject unsupported properties and CSS expressions instead of silently accepting a partial edit. */
export function validateAppearancePatch(value: unknown): Partial<AppearanceSettings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Appearance settings must be an object.');
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error('Appearance settings must be a plain object.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => key !== 'theme' && key !== 'secondaryAccent')) throw new Error('Unknown appearance setting.');
  const patch: Partial<AppearanceSettings> = {};
  if (Object.hasOwn(input, 'theme')) {
    if (input.theme !== 'dark' && input.theme !== 'light') throw new Error('Choose the dark or light theme.');
    patch.theme = input.theme;
  }
  if (Object.hasOwn(input, 'secondaryAccent')) {
    if (!isHex(input.secondaryAccent)) throw new Error('The secondary accent must be a six-digit hex color.');
    patch.secondaryAccent = input.secondaryAccent.toLowerCase();
  }
  return patch;
}

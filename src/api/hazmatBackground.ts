/**
 * The background of the main content frame.
 *
 * Scope: universal in intent. In Antimatter this is the backdrop behind the Hazmat page; on
 * Anomalous the same choice is the desktop image, because there the page is the desktop. It is
 * one setting either way, which is the point of putting it here rather than in the renderer.
 *
 * A background is a source and a treatment, kept apart on purpose. The source is what is behind
 * the page -- nothing, a picture, a video, a live page. The treatment is what is done to the
 * whole frame afterwards, which is where a CRT's scan lines belong: they are a property of the
 * imagined display, not of the thing being displayed, so they apply over a photograph, a video,
 * a live page, or nothing at all.
 */
export const BACKGROUND_SOURCES = ['none', 'image', 'video', 'web'] as const;
export type BackgroundSource = (typeof BACKGROUND_SOURCES)[number];

export const BACKGROUND_TREATMENTS = ['none', 'crt'] as const;
export type BackgroundTreatment = (typeof BACKGROUND_TREATMENTS)[number];

export const BACKGROUND_SCHEME = 'antimatter-wallpaper';

/** Images and video are copied in, so a background does not break when a file is moved. */
export const MAX_BACKGROUND_BYTES = 512 * 1024 * 1024;

export interface BackgroundChoice {
  source: BackgroundSource;
  /** For `image` and `video`, an `antimatter-wallpaper:` URL. For `web`, an https: page. */
  url: string;
  /** What to call it in Settings. */
  name: string;
  treatment: BackgroundTreatment;
  /**
   * How much to hold the background back, 0 to 1.
   *
   * A background exists to be behind something. A photograph at full strength is a photograph you
   * are looking at, and then the page is the thing in the way.
   */
  dim: number;
  /** Whether a still is cropped to fill or fitted whole. */
  fit: 'cover' | 'contain';
}

export const NO_BACKGROUND: BackgroundChoice = {
  source: 'none', url: '', name: '', treatment: 'none', dim: 0.45, fit: 'cover',
};

/**
 * Live pages we offer by name.
 *
 * Scope: application, for now. On Anomalous this becomes a theme package rather than a list in
 * the source, and a background that is a running program is an ordinary thing rather than a
 * special case.
 */
export const BACKGROUND_PRESETS: { id: string; name: string; url: string; dim: number }[] = [
  { id: 'execute', name: 'Execute', url: 'https://executesoftware.com', dim: 0.55 },
];

const isFinite01 = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

/** Never throws for a bad stored file: an unreadable preference becomes no background. */
export function normalizeBackground(value: unknown): BackgroundChoice {
  if (!value || typeof value !== 'object') return { ...NO_BACKGROUND };
  const raw = value as Record<string, unknown>;
  const source = BACKGROUND_SOURCES.includes(raw.source as BackgroundSource)
    ? raw.source as BackgroundSource
    : 'none';
  const treatment = BACKGROUND_TREATMENTS.includes(raw.treatment as BackgroundTreatment)
    ? raw.treatment as BackgroundTreatment
    : 'none';
  const url = typeof raw.url === 'string' ? raw.url : '';
  // A source that needs a URL and has not got one is no source at all.
  const usable = source === 'none' || url ? source : 'none';
  return {
    source: usable,
    url: usable === 'none' ? '' : url,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 120) : '',
    treatment,
    dim: isFinite01(raw.dim) ? raw.dim : NO_BACKGROUND.dim,
    fit: raw.fit === 'contain' ? 'contain' : 'cover',
  };
}

/** Only https, and only a page: a background must not be a way to open a local file. */
export function validateBackgroundPage(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Enter a page address.');
  let parsed: URL;
  try { parsed = new URL(value.trim()); } catch { throw new Error('That is not a web address.'); }
  if (parsed.protocol !== 'https:') throw new Error('A live background must be an https page.');
  return parsed.toString();
}

export interface HazmatBackgroundAPI {
  get(): Promise<BackgroundChoice>;
  set(choice: Partial<BackgroundChoice>): Promise<BackgroundChoice>;
  /** Opens a file chooser, copies what is chosen, and returns the new background. */
  choose(kind: 'image' | 'video'): Promise<BackgroundChoice | null>;
  clear(): Promise<BackgroundChoice>;
}

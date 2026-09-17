import { desktopCapturer, nativeImage, screen, type NativeImage } from 'electron';
import { readFileSync, statSync } from 'node:fs';
import { mediaTypeOf, READABLE_IMAGES } from './targets';

/**
 * Pictures: taking them, reading them, and shrinking them for whoever is going to look.
 *
 * Screenshots come from Electron's own desktopCapturer rather than a command-line tool. That is
 * not a preference — this machine has `xwd` and nothing else, and a packaged Antimatter cannot
 * assume even that. The capturer is already in the process, works the same on every platform we
 * ship to, and returns pixels instead of a file in a format from 1986.
 */

/**
 * The long edge a screenshot is scaled to before the seeing model gets it.
 *
 * A 1080p window passes through untouched, which is the common case and the one where reading a
 * label correctly matters. Above that the cost is real — every extra pixel is prompt the model
 * has to process before it says anything — and a 4K screenshot halved is still sharper than the
 * question being asked of it.
 */
export const LOOK_LONG_EDGE = 1920;

/** The long edge of the copy that goes in the transcript, where it is a thumbnail people click. */
export const INLINE_LONG_EDGE = 900;

/** Beyond this a file is not a screenshot, and turning it into base64 would cost more than it is worth. */
export const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

export interface LoadedImage {
  bytes: Buffer;
  mediaType: string;
  width: number;
  height: number;
}

/** Reads an image file, or says why it is not one. The caller has already bounded the path. */
export function loadImage(path: string): LoadedImage {
  const size = statSync(path).size;
  if (size === 0) throw new Error(`${path} is empty.`);
  if (size > MAX_IMAGE_BYTES) {
    throw new Error(`${path} is ${Math.round(size / 1e6)} MB, which is too large to look at.`);
  }

  const bytes = readFileSync(path);
  const mediaType = mediaTypeOf(bytes);
  if (!mediaType) {
    throw new Error(`${path} is not an image Antimatter can read — ${READABLE_IMAGES} are.`);
  }

  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error(`${path} is a ${mediaType} file that could not be decoded.`);
  const { width, height } = image.getSize();
  return { bytes, mediaType, width, height };
}

/**
 * The same picture, no larger than `longEdge` on its longest side, as PNG.
 *
 * Scaling up never happens: a 400px screenshot asked to fit 1920 comes back as itself, because
 * inventing pixels only costs the model time.
 */
export function fit(bytes: Buffer, longEdge: number): { bytes: Buffer; mediaType: string; width: number; height: number } {
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('That image could not be decoded.');
  const { width, height } = image.getSize();
  const longest = Math.max(width, height);
  if (longest <= longEdge) {
    return { bytes, mediaType: mediaTypeOf(bytes) ?? 'image/png', width, height };
  }

  const scale = longEdge / longest;
  const resized = image.resize({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    quality: 'good',
  });
  const size = resized.getSize();
  return { bytes: resized.toPNG(), mediaType: 'image/png', width: size.width, height: size.height };
}

/** What the renderer puts in an <img src>. */
export const dataUrl = (bytes: Buffer, mediaType: string): string =>
  `data:${mediaType};base64,${bytes.toString('base64')}`;

export interface CaptureTarget {
  /** Part of a window's title, matched case-insensitively. Absent captures the whole screen. */
  window?: string;
}

export interface Capture {
  bytes: Buffer;
  width: number;
  height: number;
  /** The window title, or the display, that was actually captured. */
  name: string;
}

/** The pixel size the capturer is asked for, so a returned thumbnail is the real thing. */
function fullSize(): { width: number; height: number } {
  const displays = screen.getAllDisplays();
  const width = Math.max(1280, ...displays.map((display) => display.size.width * display.scaleFactor));
  const height = Math.max(800, ...displays.map((display) => display.size.height * display.scaleFactor));
  return { width: Math.round(width), height: Math.round(height) };
}

const asBuffer = (image: NativeImage): Buffer => image.toPNG();

/**
 * A picture of a window, or of the screen.
 *
 * `desktopCapturer` returns a thumbnail per source, and the thumbnail is the capture: asked for
 * the display's own size it hands back the real pixels. Sources are matched on title rather than
 * id because the caller is a model that has just launched a program and knows what it called it,
 * not an opaque id it has never seen.
 */
export async function capture(target: CaptureTarget = {}): Promise<Capture> {
  const wanted = target.window?.trim().toLowerCase() ?? '';
  const sources = await desktopCapturer.getSources({
    types: wanted ? ['window', 'screen'] : ['screen'],
    thumbnailSize: fullSize(),
    fetchWindowIcons: false,
  });

  if (!sources.length) {
    throw new Error('The system returned no capturable windows or screens.');
  }

  const chosen = wanted
    ? (sources.find((source) => source.name.toLowerCase() === wanted) ??
      sources.find((source) => source.name.toLowerCase().includes(wanted)))
    : sources[0];

  if (!chosen) {
    const names = sources
      .map((source) => source.name)
      .filter(Boolean)
      .slice(0, 20);
    throw new Error(
      `No window matching "${target.window}" is open. Open windows: ${names.join(', ') || 'none with a title'}.`
    );
  }

  if (chosen.thumbnail.isEmpty()) {
    throw new Error(
      `"${chosen.name}" was captured as an empty image. A window that is minimised or on another ` +
        'workspace cannot be photographed; bring it to the front and try again.'
    );
  }

  const { width, height } = chosen.thumbnail.getSize();
  return { bytes: asBuffer(chosen.thumbnail), width, height, name: chosen.name };
}

/** The titles of what could be captured, for a model that guessed wrong. */
export async function capturable(): Promise<string[]> {
  const sources = await desktopCapturer.getSources({
    types: ['window', 'screen'],
    thumbnailSize: { width: 1, height: 1 },
    fetchWindowIcons: false,
  });
  return sources.map((source) => source.name).filter(Boolean);
}

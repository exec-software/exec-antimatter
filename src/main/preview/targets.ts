/**
 * What a preview is allowed to point at.
 *
 * Both halves are checks on a string a model chose, and both are the boundary rather than a
 * convenience: a URL decides what a browser engine inside the app will load, and a media type
 * decides what is handed to a decoder. They live apart from the code that acts on them so they
 * can be tested without a running Electron, which is also the reason to keep them small.
 */

const SIGNATURES: { media: string; bytes: number[] }[] = [
  { media: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { media: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { media: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { media: 'image/bmp', bytes: [0x42, 0x4d] },
];

/**
 * What an image actually is, from its first bytes, or null when it is not one.
 *
 * The extension is a claim, not a fact, and a model that has just written a PNG to `shot.jpg` is
 * exactly the caller this has to survive. WebP is checked separately because its signature is
 * RIFF at 0 and WEBP at 8, so a prefix match alone would accept any RIFF container — a WAV file
 * among them.
 */
export function mediaTypeOf(bytes: Buffer): string | null {
  for (const { media, bytes: signature } of SIGNATURES) {
    if (signature.every((byte, index) => bytes[index] === byte)) return media;
  }
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** The formats named in a message to the model, so a refusal says what would have worked. */
export const READABLE_IMAGES = 'PNG, JPEG, GIF, BMP and WebP';

/**
 * A URL the Preview pane may load, or a refusal saying why not.
 *
 * Only http and https. The pane is a real browser engine inside the application, and a `file://`
 * URL in it would read the disk from outside every workspace boundary the tools enforce; a
 * `data:` URL would run whatever script was written into it.
 */
export function previewableUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      `"${value}" is not a URL. Give a whole one, such as http://localhost:5173 — a bare path has no host to fetch it from.`
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Preview only opens http and https pages, not ${parsed.protocol.replace(':', '')}.`);
  }
  return parsed.toString();
}

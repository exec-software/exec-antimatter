import { createHash, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  isChatImageAssetId, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGE_EDGE, type ChatImageAttachment, type ChatImagePreview,
} from '../api/chatAttachments';
import { writePrivateFileAtomic } from './privateState';
import { dataUrl, decodeImage, fit, INLINE_LONG_EDGE, loadImage, type LoadedImage } from './preview/capture';

const directory = () => join(homedir(), '.antimatter', 'chat-images');
const identity = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function saveChatImage(input: unknown): ChatImageAttachment {
  const image = input as { name?: unknown; bytes?: unknown } | null;
  if (!(image?.bytes instanceof Uint8Array) || !image.bytes.byteLength || image.bytes.byteLength > MAX_CHAT_IMAGE_BYTES) {
    throw new Error('Choose a PNG or JPEG image up to 16 MiB.');
  }
  // Re-encoding strips image metadata and bounds the pixels carried by the attachment.
  const decoded = decodeImage(Buffer.from(image.bytes), 'The attached file');
  if (decoded.mediaType !== 'image/png' && decoded.mediaType !== 'image/jpeg') {
    throw new Error('Choose a PNG or JPEG image.');
  }
  const rendered = fit(decoded, MAX_CHAT_IMAGE_EDGE);
  const assetId = identity(rendered.bytes);
  writePrivateFileAtomic(join(directory(), `${assetId}.png`), rendered.bytes);
  const original = typeof image.name === 'string' ? image.name.split(/[\\/]/).pop() ?? '' : '';
  const stem = original.replace(/\.(?:png|jpe?g)$/i, '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 140);
  return {
    id: randomUUID(),
    name: `${stem || 'Clipboard screenshot'}.png`,
    size: rendered.bytes.length,
    content: '',
    imageAssetId: assetId,
  };
}

export function readChatImage(assetId: unknown): LoadedImage {
  const root = directory();
  if (!isChatImageAssetId(assetId)) throw new Error('The screenshot attachment is unavailable.');
  try {
    if (lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      const image = loadImage(join(root, `${assetId}.png`), root);
      if (identity(image.bytes) === assetId) return image;
    }
  } catch {
    // Keep private storage paths out of the provider and the activity shown to paired devices.
  }
  throw new Error('The screenshot attachment is unavailable. Paste it again to restore it.');
}

export function chatImageThumbnail(assetId: unknown): string {
  const image = fit(readChatImage(assetId), 180);
  return dataUrl(image.bytes, image.mediaType);
}

export function chatImagePreview(assetId: unknown, inline = false): ChatImagePreview {
  const image = readChatImage(assetId);
  const drawn = fit(image, inline ? INLINE_LONG_EDGE : MAX_CHAT_IMAGE_EDGE);
  return {
    dataUrl: dataUrl(drawn.bytes, drawn.mediaType),
    width: image.width,
    height: image.height,
    bytes: image.bytes.length,
  };
}

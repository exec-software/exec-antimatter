import type { Attachment } from '../types';
import { MAX_CHAT_IMAGE_BYTES, type ChatAttachmentsAPI } from '../../../src/api/chatAttachments';

/**
 * Reading files the person attached to a prompt.
 *
 * Text attachments are shared by the composer and Prompt Studio. The chat composer also
 * uploads PNG and JPEG files to the desktop's private image store.
 */

export const MAX_ATTACHMENT_BYTES = 256 * 1024;

export interface ReadAttachmentsResult {
  added: Attachment[];
  /** What was left out, already worded for display, with the reason in each entry. */
  skipped: string[];
}

const isImageFile = (file: Pick<File, 'type' | 'name'>): boolean =>
  file.type.startsWith('image/') || /\.(?:png|jpe?g)$/i.test(file.name);

export function clipboardImageFiles(clipboard: Pick<DataTransfer, 'files' | 'items'>): File[] {
  const files = Array.from(clipboard.files).filter(isImageFile);
  if (files.length) return files;
  return Array.from(clipboard.items).flatMap((item) => {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) return [];
    const file = item.getAsFile();
    return file ? [file] : [];
  });
}

export async function readAttachmentFiles(
  files: readonly File[],
  uploadImage?: ChatAttachmentsAPI['addImage']
): Promise<ReadAttachmentsResult> {
  const added: Attachment[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    if (uploadImage && isImageFile(file)) {
      const name = file.name || 'Clipboard screenshot';
      if (file.size > MAX_CHAT_IMAGE_BYTES) {
        skipped.push(`${name} (over 16 MiB)`);
      } else if (file.type.startsWith('image/') && !['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)) {
        skipped.push(`${name} (choose PNG or JPEG)`);
      } else {
        try {
          added.push(await uploadImage({ name, bytes: new Uint8Array(await file.arrayBuffer()) }));
        } catch {
          skipped.push(`${name} (image could not be attached)`);
        }
      }
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      skipped.push(`${file.name} (over ${Math.round(MAX_ATTACHMENT_BYTES / 1024)} KB)`);
      continue;
    }
    let content: string;
    try { content = await file.text(); }
    catch { skipped.push(`${file.name} (could not be read)`); continue; }
    // Text files never contain NUL characters; binary files almost always do.
    if (content.includes(String.fromCharCode(0))) {
      skipped.push(`${file.name} (not a text file)`);
      continue;
    }
    added.push({ id: crypto.randomUUID(), name: file.name, size: file.size, content });
  }
  return { added, skipped };
}

/** How the two surfaces word what they left out, so the sentence does not drift between them. */
export const skippedAttachmentNote = (skipped: readonly string[]): string =>
  skipped.length ? `Skipped ${skipped.join(', ')}` : '';

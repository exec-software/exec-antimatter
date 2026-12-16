export const MAX_CHAT_IMAGE_BYTES = 16 * 1024 * 1024;
export const CHAT_IMAGE_PREFIX = 'chat-image:';

export const CHAT_ATTACHMENTS_IPC = {
  addImage: 'chat-attachments:add-image',
  imageThumbnail: 'chat-attachments:image-thumbnail',
} as const;

export function isChatImageAssetId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export interface ChatImageAttachment {
  id: string;
  name: string;
  size: number;
  content: '';
  imageAssetId: string;
}

export interface ChatAttachmentsAPI {
  addImage(input: { name: string; bytes: Uint8Array }): Promise<ChatImageAttachment>;
  imageThumbnail(assetId: string): Promise<string>;
}

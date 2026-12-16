import assert from 'node:assert/strict';
import test from 'node:test';
import { clipboardImageFiles, readAttachmentFiles } from '../renderer/src/lib/attachments';
import { CHAT_IMAGE_PREFIX, MAX_CHAT_IMAGE_BYTES } from '../src/api/chatAttachments';
import { visibleRequestMessages } from '../src/api/requestMessages';
import { decide, machineWide } from '../src/main/toolPolicy';

const imageId = 'a'.repeat(64);

test('clipboard images capture file bytes once and keep regular files as text', async () => {
  const screenshot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'screenshot.png', { type: 'image/png' });
  const note = new File(['keep this'], 'note.txt', { type: 'text/plain' });
  const imageItem = { kind: 'file', type: 'image/png', getAsFile: () => screenshot };
  const transfer = (files: File[]) => ({
    files: files as unknown as FileList,
    items: [imageItem] as unknown as DataTransferItemList,
  });
  assert.deepEqual(clipboardImageFiles(transfer([note, screenshot])), [screenshot]);
  assert.deepEqual(clipboardImageFiles(transfer([])), [screenshot]);
  const result = await readAttachmentFiles([note, screenshot], async ({ name, bytes }) => {
    assert.equal(name, 'screenshot.png');
    assert.deepEqual([...bytes], [0x89, 0x50, 0x4e, 0x47]);
    return { id: 'image-attachment', imageAssetId: imageId, name, content: '', size: bytes.length };
  });
  assert.equal(result.added[0]?.content, 'keep this');
  assert.equal(result.added[1]?.imageAssetId, imageId);
  assert.deepEqual(result.skipped, []);
});

test('oversized clipboard images are rejected before the desktop receives any bytes', async () => {
  const file = { name: 'large.png', type: 'image/png', size: MAX_CHAT_IMAGE_BYTES + 1 } as File;
  const result = await readAttachmentFiles([file], async () => { throw new Error('Unexpected upload'); });
  assert.deepEqual(result, { added: [], skipped: ['large.png (over 16 MiB)'] });
});

test('visible prompt history gives the model a vision reference without embedding image bytes', () => {
  const message = visibleRequestMessages([{ id: 'user', role: 'user', content: 'Read this.',
    attachments: [{ name: 'details.png', content: 'payload should stay private', imageAssetId: imageId }] }])[0];
  assert.match(message.content, /Read this\./);
  assert.ok(message.content.includes(`look_at_image with path "${CHAT_IMAGE_PREFIX}${imageId}"`));
  assert.doesNotMatch(message.content, /payload should stay private/);
});

test('hosted screenshot vision uses the existing call-specific approval', () => {
  const args = { path: `${CHAT_IMAGE_PREFIX}${imageId}`, vision_destination: {
    provider: 'Vision', model: 'model', baseUrl: 'https://vision.example.test/v1',
  } };
  assert.match(machineWide('look_at_image', args) ?? '', /sends a chat screenshot to non-loopback vision source/);
  assert.equal(decide('look_at_image', 'full', args), 'ask');
});

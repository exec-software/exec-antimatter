import { useCallback } from 'react';
import type { Attachment } from '../../types';
import { AttachmentChip } from './AttachmentChip';
import { ChatImagePreview } from './ChatImagePreview';
import { useConversationUi } from './conversationUi';

interface Props {
  /** Workspace-relative path of the image the call showed. */
  path: string;
  title: string;
  workspace?: string;
}

/** Render workspace previews in place, fetching their pixels through the workspace boundary. */
export function InlineImage({ path, title, workspace }: Props) {
  const { activeWorkspace, openPreview } = useConversationUi();
  const loadImage = useCallback((inline: boolean) => window.electronAPI.preview.image(path, workspace, inline), [path, workspace]);
  return (
    <div className="ml-6 mt-1.5">
      <ChatImagePreview
        key={JSON.stringify([activeWorkspace, workspace, path])}
        title={title}
        location={path}
        loadImage={loadImage}
        onOpenPreview={() => openPreview({ kind: 'image', target: path, title, workspace })}
      />
    </div>
  );
}

/** A sent screenshot uses the same controls as a generated image. */
export function InlineImageAttachment({ attachment }: { attachment: Attachment }) {
  const assetId = attachment.imageAssetId;
  const loadImage = useCallback(async (inline: boolean) => {
    const api = window.electronAPI?.chatAttachments;
    if (!assetId || !api?.imagePreview) throw new Error('Screenshot preview is unavailable.');
    return api.imagePreview(assetId, inline);
  }, [assetId]);

  if (!assetId || !window.electronAPI?.chatAttachments?.imagePreview) {
    return <AttachmentChip attachment={attachment} />;
  }

  return <ChatImagePreview key={assetId} title={attachment.name} loadImage={loadImage} compact />;
}

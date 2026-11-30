import { useEffect, useRef, useState } from 'react';
import type { ImageDocument } from '../../../../../src/api/imageEditor';

export function useImageAssets(image: ImageDocument | null) {
  const [state, setState] = useState<{ id: string | null; images: Map<string, HTMLImageElement>; error: string }>({ id: null, images: new Map(), error: '' });
  const cached = useRef(state);
  const ids = image?.layers.flatMap((layer) => layer.kind === 'raster' ? [layer.assetId] : []) ?? [];
  const signature = [...new Set(ids)].sort().join(',');
  const id = image?.id ?? null;
  useEffect(() => {
    let stale = false;
    if (!id) { setState({ id: null, images: new Map(), error: '' }); return; }
    const assetIds = signature ? signature.split(',') : [];
    const previous = cached.current.id === id ? cached.current.images : new Map<string, HTMLImageElement>();
    void Promise.all(assetIds.map(async (assetId) => {
      const existing = previous.get(assetId);
      if (existing) { return [assetId, existing] as const; }
      const dataUrl = await window.electronAPI.imageEditor.readAsset(id, assetId);
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      return [assetId, image] as const;
    })).then((entries) => { if (!stale) { const next = { id, images: new Map(entries), error: '' }; cached.current = next; setState(next); } })
      .catch((cause: unknown) => { if (!stale) { setState({ id, images: new Map(), error: cause instanceof Error ? cause.message : 'An image layer could not be decoded.' }); } });
    return () => { stale = true; };
  }, [id, signature]);
  const images = state.id === id ? state.images : new Map<string, HTMLImageElement>();
  return { assets: images, ready: ids.every((assetId) => images.has(assetId)), error: state.id === id ? state.error : '' };
}

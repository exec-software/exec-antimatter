import { useEffect, useRef, useState } from 'react';
import { AUDIO_DECODED_SAMPLE_LIMIT, type AudioDocument } from '../../../../../src/api/audioEditor';
import type { DecodedAudio } from './audioEngine';

export function useAudioAssets(document: AudioDocument | null) {
  const cache = useRef<{ id: string; buffers: Map<string, AudioBuffer> }>({ id: '', buffers: new Map() });
  const [buffers, setBuffers] = useState<DecodedAudio>(new Map());
  const [ready, setReady] = useState(false);
  const [loadedSignature, setLoadedSignature] = useState('');
  const [error, setError] = useState('');
  const referenced = new Set(document?.clips.map((clip) => clip.assetId));
  const required = document?.assets.filter((asset) => referenced.has(asset.id)) ?? [];
  const signature = document ? `${document.id}:${required.map((asset) => asset.id).join(',')}` : '';
  useEffect(() => {
    let cancelled = false;
    setReady(false); setError('');
    if (!document) { cache.current = { id: '', buffers: new Map() }; setBuffers(new Map()); return; }
    if (required.reduce((sum, asset) => sum + asset.frames * asset.channels, 0) > AUDIO_DECODED_SAMPLE_LIMIT) {
      setError('This session exceeds the 512 MiB decoded audio limit. Remove clips or use shorter source files.'); return;
    }
    const previous = cache.current.id === document.id ? cache.current.buffers : new Map<string, AudioBuffer>();
    const current = { id: document.id, buffers: new Map<string, AudioBuffer>() };
    cache.current = current;
    void (async () => {
      for (const asset of required) {
        let buffer = previous.get(asset.id);
        if (!buffer) {
          const dataUrl = await window.electronAPI.audioEditor.readAsset(document.id, asset.id);
          if (cancelled) { return; }
          const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1);
          const raw = atob(encoded);
          const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
          const context = new OfflineAudioContext(1, 1, asset.sampleRate);
          buffer = await context.decodeAudioData(bytes.buffer);
          if (buffer.numberOfChannels !== asset.channels || Math.abs(buffer.duration - asset.duration) > 2 / asset.sampleRate) {
            throw new Error(`The audio metadata for “${asset.name}” does not match its decoded samples.`);
          }
        }
        if (cancelled) { return; }
        current.buffers.set(asset.id, buffer);
      }
      if (!cancelled) { setBuffers(new Map(current.buffers)); setLoadedSignature(signature); setReady(true); }
    })().catch((cause: unknown) => { if (!cancelled) { setError(cause instanceof Error ? cause.message : 'Audio could not be decoded.'); } });
    return () => { cancelled = true; };
  }, [signature]);
  return { buffers, ready: ready && loadedSignature === signature, error };
}

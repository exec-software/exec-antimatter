import { useEffect, useRef, useState } from 'react';
import { GripVertical, Headphones, VolumeX } from 'lucide-react';
import type { AudioClip, AudioDocument, AudioEdit } from '../../../../../src/api/audioEditor';
import { audioTime, type DecodedAudio } from './audioEngine';

const HEADER = 176;
const TRACK = 92;
export function snapAudioTime(value: number, tempo: number, division: number): number {
  const interval = 60 / tempo * division;
  return Math.max(0, Math.round(value / interval) * interval);
}

function Waveform({ buffer, clip, width, color }: { buffer?: AudioBuffer; clip: AudioClip; width: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) { return; }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { root: canvas.closest('[data-audio-timeline]'), rootMargin: '160px' });
    observer.observe(canvas); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) { return; }
    if (!visible) { canvas.width = 1; canvas.height = 1; return; }
    const pixels = Math.max(1, Math.min(2048, Math.ceil(width)));
    canvas.width = pixels; canvas.height = 44;
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, pixels, 44); context.fillStyle = color;
    if (!buffer) { return; }
    const channel = buffer.getChannelData(0);
    const start = Math.floor(clip.offset * buffer.sampleRate);
    const end = Math.min(channel.length, Math.ceil((clip.offset + clip.duration) * buffer.sampleRate));
    for (let x = 0; x < pixels; x++) {
      const first = start + Math.floor((end - start) * x / pixels);
      const last = Math.max(first + 1, start + Math.floor((end - start) * (x + 1) / pixels));
      const stride = Math.max(1, Math.floor((last - first) / 128));
      let minimum = 0;
      let maximum = 0;
      for (let sample = first; sample < last; sample += stride) { minimum = Math.min(minimum, channel[sample] ?? 0); maximum = Math.max(maximum, channel[sample] ?? 0); }
      const top = 22 - maximum * 20;
      context.fillRect(x, top, 1, Math.max(1, (maximum - minimum) * 20));
    }
  }, [visible, buffer, clip.offset, clip.duration, width, color]);
  return <canvas ref={ref} width={1} height={1} className="pointer-events-none block h-11 w-full opacity-80" aria-hidden="true" />;
}

export function AudioTimeline({ document, assets, position, onSeek, zoom, snap, selectedClipId, selectedTrackId,
  onSelectClip, onSelectTrack, edit, disabled, loop }: {
  document: AudioDocument; assets: DecodedAudio; position: number; onSeek(value: number): void; zoom: number; snap: number;
  selectedClipId: string | null; selectedTrackId: string | null;
  onSelectClip(id: string | null): void; onSelectTrack(id: string): void;
  edit(edits: AudioEdit[], revision?: number): Promise<unknown>; disabled: boolean;
  loop: { enabled: boolean; start: number; end: number };
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<AudioClip | null>(null);
  const draftRef = useRef<AudioClip | null>(null);
  const updateDraft = (value: AudioClip | null) => { draftRef.current = value; setDraft(value); };
  const gesture = useRef<{ id: string; documentId: string; revision: number; pointerId: number; x: number;
    clip: AudioClip; mode: 'move' | 'left' | 'right'; originalScroll: number } | null>(null);
  const contentEnd = document.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
  const seconds = Math.max(16, contentEnd + 8, loop.enabled ? loop.end + 4 : 0, position + 4);
  const width = Math.ceil(seconds * zoom);
  const beatsPerBar = document.timeSignature.numerator;
  const beatSeconds = 60 / document.tempo * (4 / document.timeSignature.denominator);
  const barSeconds = beatSeconds * beatsPerBar;
  const rulerInterval = barSeconds * Math.max(1, Math.ceil(60 / (barSeconds * zoom)), Math.ceil(seconds / barSeconds / 2000));
  const markers = Math.min(2000, Math.ceil(seconds / rulerInterval));
  const displayedClips = document.clips.map((clip) => draft?.id === clip.id ? draft : clip);
  // Overlapping clips remain separately selectable; every clip still mixes on its owning track.
  const lanes = new Map<string, number>();
  const heights = new Map<string, number>();
  for (const track of document.tracks) {
    const ends: number[] = [];
    for (const clip of displayedClips.filter((entry) => entry.trackId === track.id).sort((left, right) => left.start - right.start)) {
      let lane = ends.findIndex((end) => end <= clip.start);
      if (lane < 0) { lane = ends.length; }
      ends[lane] = clip.start + clip.duration; lanes.set(clip.id, lane);
    }
    heights.set(track.id, Math.max(TRACK, ends.length * 82 + 10));
  }
  useEffect(() => { gesture.current = null; draftRef.current = null; setDraft(null); }, [document.id]);
  const begin = (event: React.PointerEvent, clip: AudioClip, mode: 'move' | 'left' | 'right') => {
    event.stopPropagation();
    onSelectClip(clip.id); onSelectTrack(clip.trackId);
    if (disabled || event.button !== 0) { return; }
    event.preventDefault(); viewport.current?.setPointerCapture(event.pointerId);
    gesture.current = { id: clip.id, documentId: document.id, revision: document.revision, pointerId: event.pointerId,
      x: event.clientX, clip, mode,
      originalScroll: viewport.current?.scrollLeft ?? 0 };
    updateDraft(clip);
  };
  const move = (event: React.PointerEvent) => {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) { return; }
    const delta = (event.clientX - active.x + (viewport.current?.scrollLeft ?? 0) - active.originalScroll) / zoom;
    const snapped = (value: number) => snap > 0 && !event.altKey ? snapAudioTime(value, document.tempo, snap) : Math.max(0, value);
    const original = active.clip;
    const asset = document.assets.find((entry) => entry.id === original.assetId);
    let next = { ...original };
    if (active.mode === 'move') {
      const target = [...(viewport.current?.querySelectorAll<HTMLElement>('[data-audio-track]') ?? [])].find((row) => {
        const rect = row.getBoundingClientRect(); return event.clientY >= rect.top && event.clientY < rect.bottom;
      });
      next.start = Math.min(7200 - original.duration, snapped(original.start + delta));
      next.trackId = target?.dataset.audioTrack ?? original.trackId;
    } else if (active.mode === 'left') {
      const start = Math.min(original.start + original.duration - 0.01, Math.max(original.start - original.offset, snapped(original.start + delta)));
      next = { ...next, start, offset: original.offset + start - original.start, duration: original.duration - start + original.start };
    } else {
      const end = Math.min(original.start + (asset?.duration ?? original.duration) - original.offset, 7200,
        Math.max(original.start + 0.01, snapped(original.start + original.duration + delta)));
      next.duration = end - original.start;
    }
    const fadeTotal = next.fadeIn + next.fadeOut;
    if (fadeTotal > next.duration) { const ratio = next.duration / fadeTotal; next.fadeIn *= ratio; next.fadeOut *= ratio; }
    updateDraft(next);
  };
  const finish = (event: React.PointerEvent, cancel = false) => {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) { return; }
    const latest = draftRef.current;
    gesture.current = null; updateDraft(null);
    if (viewport.current?.hasPointerCapture(event.pointerId)) { viewport.current.releasePointerCapture(event.pointerId); }
    if (cancel || !latest || document.id !== active.documentId) { return; }
    const { start, offset, duration, trackId, fadeIn, fadeOut } = latest;
    if ([start, offset, duration, trackId, fadeIn, fadeOut].every((value, index) => value === [active.clip.start, active.clip.offset, active.clip.duration, active.clip.trackId, active.clip.fadeIn, active.clip.fadeOut][index])) { return; }
    void edit([{ op: 'update-clip', clipId: active.id, patch: { start, offset, duration, trackId, fadeIn, fadeOut } }], active.revision);
  };
  return <div ref={viewport} onPointerMove={move} onPointerUp={(event) => finish(event)} onPointerCancel={(event) => finish(event, true)} className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-surface" data-audio-timeline="true">
    <div className="relative min-h-full" style={{ width: HEADER + width }}>
      <div className="sticky top-0 z-20 flex h-9 border-b border-line bg-surface-2">
        <div className="sticky left-0 z-30 flex shrink-0 items-center border-r border-line bg-surface-2 px-3 text-[10px] uppercase tracking-wider text-ink-3" style={{ width: HEADER }}>Tracks / mixer</div>
        <div role="slider" aria-label="Timeline playhead" aria-valuemin={0} aria-valuemax={seconds} aria-valuenow={position} tabIndex={0}
          className="relative cursor-crosshair" style={{ width }} onPointerDown={(event) => {
            const rect = event.currentTarget.getBoundingClientRect(); onSeek(Math.max(0, (event.clientX - rect.left) / zoom));
          }} onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); onSeek(position + (event.key === 'ArrowLeft' ? -beatSeconds : beatSeconds)); } }}>
          {Array.from({ length: markers }, (_, index) => <span key={index} className="absolute bottom-0 h-5 border-l border-line pl-1 text-[10px] text-ink-3" style={{ left: index * rulerInterval * zoom }}>{Math.round(index * rulerInterval / barSeconds) + 1}</span>)}
        </div>
      </div>
      {document.tracks.map((track) => <div key={track.id} className="relative flex border-b border-line" style={{ height: heights.get(track.id) }} data-audio-track={track.id}>
        <div className={`sticky left-0 z-10 flex shrink-0 flex-col gap-2 border-r border-line px-3 py-2 ${track.id === selectedTrackId ? 'bg-surface-3' : 'bg-surface-2'}`} style={{ width: HEADER }}>
          <button type="button" className="flex items-center gap-1.5 text-left text-xs text-ink" onClick={() => { onSelectTrack(track.id); onSelectClip(null); }} aria-label={`Select track ${track.name}`}><span className="h-2 w-2 rounded-full" style={{ background: track.color }} /><span className="min-w-0 flex-1 truncate">{track.name}</span><GripVertical size={12} className="text-ink-3" /></button>
          <div className="flex items-center gap-1">
            <button type="button" aria-label={`Mute ${track.name}`} aria-pressed={track.mute} disabled={disabled} onClick={() => void edit([{ op: 'update-track', trackId: track.id, patch: { mute: !track.mute } }])} className={`rounded px-1.5 py-1 text-[10px] ${track.mute ? 'bg-warning/20 text-warning' : 'bg-surface text-ink-3'}`}><VolumeX size={12} /></button>
            <button type="button" aria-label={`Solo ${track.name}`} aria-pressed={track.solo} disabled={disabled} onClick={() => void edit([{ op: 'update-track', trackId: track.id, patch: { solo: !track.solo } }])} className={`rounded px-1.5 py-1 text-[10px] ${track.solo ? 'bg-primary/20 text-primary' : 'bg-surface text-ink-3'}`}><Headphones size={12} /></button>
            <span className="ml-auto text-[10px] tabular-nums text-ink-3">{track.gain === 0 ? '−∞' : (20 * Math.log10(track.gain)).toFixed(1)} dB</span>
          </div>
        </div>
        <div className="relative" style={{ width, backgroundImage: 'linear-gradient(to right, var(--ds-border-color, #ffffff0b) 1px, transparent 1px)', backgroundSize: `${barSeconds * zoom}px 100%` }}
          onPointerDown={(event) => { if (event.target === event.currentTarget) { onSelectTrack(track.id); onSelectClip(null); onSeek((event.clientX - event.currentTarget.getBoundingClientRect().left) / zoom); } }}>
          {displayedClips.filter((clip) => clip.trackId === track.id).map((clip) => {
            const selected = clip.id === selectedClipId;
            return <div key={clip.id} role="button" aria-label={`Clip ${clip.name}`} aria-pressed={selected} tabIndex={0} data-audio-clip={clip.id}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectClip(clip.id); onSelectTrack(track.id); } }}
              onPointerDown={(event) => begin(event, clip, 'move')}
              className={`absolute h-[74px] cursor-grab overflow-hidden rounded border active:cursor-grabbing ${selected ? 'border-primary ring-1 ring-primary/40' : 'border-white/10'}`} style={{ top: 8 + (lanes.get(clip.id) ?? 0) * 82, left: clip.start * zoom, width: Math.max(5, clip.duration * zoom), background: `${track.color}22` }}>
              <div className="pointer-events-none flex h-6 items-center gap-2 px-2 text-[10px] text-ink"><span className="min-w-0 flex-1 truncate">{clip.name}</span>{selected && clip.duration * zoom > 90 && <span className="text-ink-3">{audioTime(clip.duration)}</span>}</div>
              <Waveform buffer={assets.get(clip.assetId)} clip={clip} width={clip.duration * zoom} color={track.color} />
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${Math.max(1, clip.duration * zoom)} 74`} preserveAspectRatio="none" aria-hidden="true"><path d={`M0,74 L${clip.fadeIn * zoom},0 L${Math.max(0, (clip.duration - clip.fadeOut) * zoom)},0 L${clip.duration * zoom},74`} fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1" /></svg>
              <div role="separator" aria-label={`Trim start of ${clip.name}`} onPointerDown={(event) => begin(event, clip, 'left')} className="absolute bottom-0 left-0 top-0 w-1.5 cursor-ew-resize hover:bg-white/30" />
              <div role="separator" aria-label={`Trim end of ${clip.name}`} onPointerDown={(event) => begin(event, clip, 'right')} className="absolute bottom-0 right-0 top-0 w-1.5 cursor-ew-resize hover:bg-white/30" />
            </div>;
          })}
        </div>
      </div>)}
      {loop.enabled && <div className="pointer-events-none absolute bottom-0 top-9 border-x border-primary/40 bg-primary/5" style={{ left: HEADER + loop.start * zoom, width: (loop.end - loop.start) * zoom }} />}
      <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-primary" style={{ left: HEADER + position * zoom }}><div className="absolute top-0 -ml-1 h-2 w-2 rotate-45 bg-primary" /></div>
      {!document.clips.length && <p className="sticky left-0 mt-8 w-[min(100%,600px)] px-8 text-center text-xs text-ink-3">Import a WAV file or generate audio to begin arranging. Original audio stays untouched as you edit clips.</p>}
    </div>
  </div>;
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AudioDocument } from '../../../../../src/api/audioEditor';
import { arrangementEnd, scheduleArrangement, type DecodedAudio } from './audioEngine';

export interface AudioLoop { enabled: boolean; start: number; end: number }

export function useAudioTransport(document: AudioDocument | null, assets: DecodedAudio, ready: boolean) {
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [loop, setLoop] = useState<AudioLoop>({ enabled: false, start: 0, end: 4 });
  const [error, setError] = useState('');
  const context = useRef<AudioContext | null>(null);
  const cursor = useRef(0);
  const token = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const cycles = useRef<Array<{ when: number; end: number; from: number; to: number; disconnect(): void }>>([]);
  const current = useRef({ document, assets, ready, loop });
  current.current = { document, assets, ready, loop };
  const running = useRef(false);
  const stopNodes = useCallback(() => {
    if (timer.current) { clearInterval(timer.current); timer.current = null; }
    for (const cycle of cycles.current) { cycle.disconnect(); }
    cycles.current = [];
    running.current = false;
  }, []);
  const measure = useCallback(() => {
    const now = context.current?.currentTime ?? 0;
    const cycle = cycles.current.find((entry) => now >= entry.when && now < entry.end) ?? cycles.current[0];
    if (cycle) { return Math.min(cycle.to, Math.max(cycle.from, cycle.from + now - cycle.when)); }
    return cursor.current;
  }, []);
  const pause = useCallback(() => {
    cursor.current = measure(); ++token.current; stopNodes(); setPosition(cursor.current); setPlaying(false);
  }, [measure, stopNodes]);
  const stop = useCallback(() => { ++token.current; stopNodes(); cursor.current = 0; setPosition(0); setPlaying(false); }, [stopNodes]);
  const play = useCallback(async (at?: number) => {
    const state = current.current;
    if (!state.document || !state.ready || !state.document.clips.length) { return; }
    const request = ++token.current;
    stopNodes(); setError('');
    try {
      const end = arrangementEnd(state.document);
      const region = state.loop.enabled ? state.loop : { start: 0, end };
      if (region.end <= region.start || (state.loop.enabled && region.end - region.start < 0.25) || region.end > 7200 || region.start < 0) {
        throw new Error('Playback needs a valid range within the two-hour timeline. Loops must be at least a quarter second.');
      }
      const candidate = at ?? cursor.current;
      const start = candidate < region.start || candidate >= region.end ? region.start : candidate;
      context.current ??= new AudioContext({ sampleRate: 48000 });
      const engine = context.current;
      await engine.resume();
      if (request !== token.current) { return; }
      const schedule = (from: number, to: number, when: number) => {
        const disconnect = scheduleArrangement(engine, state.document!, state.assets, engine.destination, from, to, when);
        cycles.current.push({ when, end: when + to - from, from, to, disconnect });
      };
      schedule(start, region.end, engine.currentTime + 0.03);
      cursor.current = start; setPosition(start); setPlaying(true); running.current = true;
      const tick = () => {
        if (request !== token.current) { return; }
        const now = engine.currentTime;
        if (state.loop.enabled) {
          let next = cycles.current.at(-1)!.end;
          // Schedule from the audio clock; JavaScript timer jitter must not introduce loop gaps.
          while (next < now + 2) { schedule(region.start, region.end, next); next = cycles.current.at(-1)!.end; }
        }
        const last = cycles.current.at(-1);
        if (!state.loop.enabled && last && now >= last.end) {
          cursor.current = region.end; setPosition(region.end); stopNodes(); setPlaying(false); return;
        }
        cursor.current = measure(); setPosition(cursor.current);
        while (cycles.current.length > 1 && cycles.current[0].end < now) { cycles.current.shift()!.disconnect(); }
      };
      tick(); timer.current = setInterval(tick, 40);
    } catch (cause) {
      if (request === token.current) { stopNodes(); setPlaying(false); setError(cause instanceof Error ? cause.message : 'Audio playback could not start.'); }
    }
  }, [measure, stopNodes]);
  const seek = useCallback((value: number) => {
    const next = Math.max(0, Math.min(7200, value));
    if (running.current) { void play(next); }
    else { cursor.current = next; setPosition(next); }
  }, [play]);
  const identity = useRef(document?.id);
  useEffect(() => {
    if (identity.current !== document?.id) { identity.current = document?.id; stop(); }
    else if (running.current) { if (ready) { void play(measure()); } else { pause(); } }
  }, [document?.id, document?.revision, loop.enabled, loop.start, loop.end, assets, ready, measure, pause, play, stop]);
  useEffect(() => () => {
    ++token.current; stopNodes(); void context.current?.close(); context.current = null;
  }, [stopNodes]);
  return { playing, position, play, pause, stop, seek, loop, setLoop, error };
}

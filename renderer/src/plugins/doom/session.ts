/**
 * A Doom session, without any opinion about how it looks.
 *
 * Extracted from the panel so that two interfaces can run the same game. The save handshake below
 * is the reason: it waits on outstanding slot writes, reports disk failures, and times out rather
 * than hanging the application on close. That is intricate, it is covered by tests, and a second
 * copy of it would be a second thing to get wrong.
 *
 * What stays here is everything that is true of the game wherever it is drawn: the engine, the
 * session, the save traffic, and the frame the engine lives in. What the frame is surrounded by
 * is the caller's business.
 */
import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_DOOM_GAME_ID, validateDoomSaves,
  type DoomAPI, type DoomRuntime, type DoomSession, type DoomWad,
} from '../../../../src/api/doom';
import { persistDoomSave, registerDoomSnapshot } from '../../lib/doomSaves';

export interface DoomLaunch {
  engine: DoomRuntime;
  session: DoomSession;
  wad: DoomWad | null;
  channel: string;
}

export function useDoomGame() {
  const api = (window.electronAPI as unknown as { doom: DoomAPI }).doom;
  const [wad, setWad] = useState<DoomWad | null>(null);
  const [launch, setLaunch] = useState<DoomLaunch | null>(null);
  const [pending, setPending] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const alive = useRef(true);
  const saving = useRef(Promise.resolve());
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!launch) return;
    const snapshots = new Map<string, { resolve(): void; reject(error: unknown): void }>();
    const stopSnapshots = running ? registerDoomSnapshot(() => new Promise<void>((resolve, reject) => {
      if (!frame.current?.contentWindow) { void saving.current.then(resolve, reject); return; }
      const id = crypto.randomUUID(); snapshots.set(id, { resolve, reject });
      frame.current.contentWindow.postMessage({ channel: launch.channel, kind: 'flush', detail: { id } }, '*');
    })) : () => {};
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || !event.data || typeof event.data !== 'object') return;
      if (event.data.kind === 'ready') {
        frame.current?.contentWindow?.postMessage({ channel: launch.channel, kind: 'boot', detail: { engine: launch.engine, wad: launch.wad, saves: launch.session.saves } }, '*'); return;
      }
      if (event.data.channel !== launch.channel) return;
      if (event.data.kind === 'running') { setRunning(true); setPending(false); }
      if (event.data.kind === 'error') { setError(String(event.data.detail).slice(0, 500)); setPending(false); }
      if (event.data.kind === 'save' || event.data.kind === 'snapshot') {
        const snapshot = event.data.kind === 'snapshot' ? snapshots.get(event.data.detail?.id) : undefined;
        if (event.data.kind === 'snapshot' && !snapshot) return;
        try {
          const files = validateDoomSaves(snapshot ? event.data.detail.files : event.data.detail);
          if (!snapshot) setSaved('Saving game…');
          saving.current = persistDoomSave(launch.session.token, () => api.save(launch.session.token, files)).then(() => { snapshot?.resolve(); if (snapshot) snapshots.delete(event.data.detail.id); if (alive.current) { if (!snapshot) setSaved('Game saved.'); setError(''); } }).catch((failure) => { snapshot?.reject(failure); if (snapshot) snapshots.delete(event.data.detail.id); if (alive.current) { setSaved(''); setError(`Save failed: ${failure instanceof Error ? failure.message : 'Try saving again.'}`); } });
        } catch (failure) { snapshot?.reject(failure); if (snapshot) snapshots.delete(event.data.detail.id); setError('The engine returned an invalid save file.'); }
      }
    };
    window.addEventListener('message', onMessage);
    return () => { window.removeEventListener('message', onMessage); stopSnapshots(); for (const snapshot of snapshots.values()) void saving.current.then(snapshot.resolve, snapshot.reject); snapshots.clear(); };
  }, [launch, api, running]);

  const start = async () => {
    setPending(true); setError(''); setSaved('');
    try {
      await saving.current;
      const engine = await api.runtime();
      const session = await api.openSession(wad?.gameId ?? DEFAULT_DOOM_GAME_ID);
      if (alive.current) setLaunch({ engine, session, wad, channel: crypto.randomUUID() });
    } catch (failure) { if (alive.current) { setPending(false); setError(failure instanceof Error ? failure.message : 'Could not load Doom.'); } }
  };

  const command = (kind: string) => frame.current?.contentWindow?.postMessage({ channel: launch?.channel, kind }, '*');

  /** Leaves the game, after any save in flight has landed. */
  const exit = async () => {
    await saving.current;
    setLaunch(null); setRunning(false); setSaved('');
  };

  const chooseWad = async () => {
    setError('');
    try { const selected = await api.chooseWad(); if (selected) setWad(selected); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not read WAD.'); }
  };

  return {
    wad, setWad, launch, pending, running, error, saved, frame,
    start, exit, command, chooseWad,
  };
}

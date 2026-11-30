import { useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Copy, Download, FilePlus2, FolderOpen, Music2, Pause, Play, Plus, Redo2, Repeat2, Save, Scissors, Settings2, Sparkles, Square, Trash2, Undo2, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import { newAudioTrack, type AudioClipPatch, type AudioDocumentView, type AudioTrackPatch } from '../../../../../src/api/audioEditor';
import { AudioButton, AudioField, AudioTextField, NumericField, fieldClass } from './AudioControls';
import { AudioTimeline } from './AudioTimeline';
import { arrangementEnd, audioTime, encodeMixWav, renderAudioMix } from './audioEngine';
import { useAudioAssets } from './useAudioAssets';
import { useAudioDocument } from './useAudioDocument';
import { useAudioTransport } from './useAudioTransport';

export interface AudioWorkbenchProps {
  documentId: string | null;
  onDocumentChange(id: string | null): void;
  onContextChange?(text: string): void;
  renderGeneration?(view: AudioDocumentView, onDocumentUpdated: (view: AudioDocumentView) => void,
    placement: { trackId: string | null; start: number }): ReactNode;
}

export function AudioWorkbench({ documentId, onDocumentChange, onContextChange, renderGeneration }: AudioWorkbenchProps) {
  const state = useAudioDocument(documentId, onDocumentChange);
  const { view, documents, busy, loading, error, perform, edit, acceptView, openView, setError } = state;
  const document = view?.document ?? null;
  const assets = useAudioAssets(document);
  const transport = useAudioTransport(document, assets.buffers, assets.ready);
  const [trackId, setTrackId] = useState<string | null>(null);
  const [clipId, setClipId] = useState<string | null>(null);
  const [panel, setPanel] = useState<'inspector' | 'session' | 'generate'>('inspector');
  const [newOpen, setNewOpen] = useState(false);
  const [title, setTitle] = useState('Untitled session');
  const [zoom, setZoom] = useState(80);
  const [snap, setSnap] = useState(1);
  const [exportNote, setExportNote] = useState('');
  const [exporting, setExporting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const selectedTrack = document?.tracks.find((track) => track.id === trackId) ?? document?.tracks[0] ?? null;
  const selectedClip = document?.clips.find((clip) => clip.id === clipId) ?? null;
  const selectedAsset = document?.assets.find((asset) => asset.id === selectedClip?.assetId);
  const duration = document ? arrangementEnd(document) : 0;
  useEffect(() => { void window.electronAPI.audioEditor.activity({ playing: transport.playing, exporting }).catch(() => {}); }, [transport.playing, exporting]);
  useEffect(() => () => { void window.electronAPI.audioEditor.activity({ playing: false, exporting: false }).catch(() => {}); }, []);
  useEffect(() => { setTrackId(null); setClipId(null); setExportNote(''); setDeleteOpen(false); }, [document?.id]);
  useEffect(() => {
    onContextChange?.(document
      ? `Audio universe. Session "${document.title}" (${document.id}), revision ${document.revision}, ${document.tempo} BPM, ${document.timeSignature.numerator}/${document.timeSignature.denominator}, ${document.tracks.length} tracks, ${document.clips.length} clips.${selectedTrack ? ` Selected track: ${selectedTrack.name} (${selectedTrack.id}).` : ''}${selectedClip ? ` Selected clip: ${selectedClip.name} (${selectedClip.id}).` : ''} Use audio editor tools to inspect and edit the arrangement.`
      : 'Audio universe. No session is open.');
  }, [document, selectedTrack, selectedClip, onContextChange]);
  const create = () => perform(async () => {
    const next = await window.electronAPI.audioEditor.create({ title }); openView(next); setNewOpen(false); return next;
  });
  const importProject = () => perform(async () => { const next = await window.electronAPI.audioEditor.importProject(); if (next) { openView(next); } return next; });
  const importAudio = () => {
    if (document) { void perform(async () => {
      const next = await window.electronAPI.audioEditor.chooseAudio(document.id, document.revision, selectedTrack?.id, transport.position);
      if (next) { const clip = next.document.clips.at(-1); setClipId(clip?.id ?? null); setTrackId(clip?.trackId ?? null); setPanel('inspector'); }
      return next;
    }); }
  };
  const addTrack = () => {
    if (!document) { return; }
    const colors = ['#7c6ef6', '#35b9a6', '#dfaa66', '#df7b9c', '#66a8df'];
    const track = newAudioTrack(crypto.randomUUID(), `Track ${document.tracks.length + 1}`, colors[document.tracks.length % colors.length]);
    setTrackId(track.id); setClipId(null); void edit([{ op: 'add-track', track }]);
  };
  const updateTrack = (patch: AudioTrackPatch) => { if (selectedTrack) { void edit([{ op: 'update-track', trackId: selectedTrack.id, patch }]); } };
  const updateClip = (patch: AudioClipPatch) => { if (selectedClip) { void edit([{ op: 'update-clip', clipId: selectedClip.id, patch }]); } };
  const split = () => { if (selectedClip) { void edit([{ op: 'split-clip', clipId: selectedClip.id, at: transport.position, newClipId: crypto.randomUUID() }]); } };
  const duplicate = () => { if (selectedClip) { const id = crypto.randomUUID(); void edit([{ op: 'duplicate-clip', clipId: selectedClip.id, newClipId: id }]).then((result) => { if (result) { setClipId(id); } }); } };
  const removeClip = () => { if (selectedClip) { void edit([{ op: 'remove-clip', clipId: selectedClip.id }]).then((result) => { if (result) { setClipId(null); } }); } };
  const undo = () => { if (document && view?.canUndo) { void perform(() => window.electronAPI.audioEditor.undo(document.id, document.revision)); } };
  const redo = () => { if (document && view?.canRedo) { void perform(() => window.electronAPI.audioEditor.redo(document.id, document.revision)); } };
  const exportMix = () => {
    if (!document || !assets.ready) { return; }
    transport.pause(); setExportNote('Rendering stereo mix…'); setExporting(true);
    void perform(async () => {
      try {
        await window.electronAPI.audioEditor.activity({ playing: false, exporting: true });
        const mix = await renderAudioMix(document, assets.buffers);
        const encoded = encodeMixWav(mix);
        const saved = await window.electronAPI.audioEditor.exportWav(document.title, encoded.dataUrl);
        setExportNote(saved ? `Exported 48 kHz stereo WAV.${encoded.clippedSamples ? ` ${encoded.clippedSamples.toLocaleString()} samples clipped; lower the master or track gain for more headroom.` : ` Peak ${encoded.peak > 0 ? (20 * Math.log10(encoded.peak)).toFixed(1) : '−∞'} dBFS.`}` : 'Export cancelled.');
      } catch (cause) { setExportNote(''); throw cause; }
    }).finally(() => setExporting(false));
  };
  const reorderTrack = (direction: -1 | 1) => {
    if (!document || !selectedTrack) { return; }
    const index = document.tracks.findIndex((track) => track.id === selectedTrack.id);
    const beforeId = direction === 1 ? document.tracks[index + 2]?.id ?? null : document.tracks[index - 1]?.id ?? null;
    void edit([{ op: 'reorder-track', trackId: selectedTrack.id, beforeId }]);
  };
  const keydown = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')) { return; }
    if (event.code === 'Space') { event.preventDefault(); transport.playing ? transport.pause() : void transport.play(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeClip(); }
    else if (event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); split(); }
  };
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-ink" onKeyDown={keydown} tabIndex={-1} data-audio-workbench="true">
    <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface-2 px-2 py-1.5">
      <select aria-label="Audio session" className="mr-1 max-w-[240px] rounded bg-transparent px-1 py-1.5 text-xs text-ink outline-none" value={documentId ?? ''} disabled={busy}
        onChange={(event) => onDocumentChange(event.target.value || null)}><option value="">Choose a session</option>{documents.map((session) => <option key={session.id} value={session.id}>{session.title}</option>)}</select>
      <AudioButton icon={FilePlus2} label="New audio session" disabled={busy} onClick={() => setNewOpen(!newOpen)} />
      <AudioButton icon={FolderOpen} label="Open audio project" disabled={busy} onClick={() => void importProject()} />
      <span className="mx-1 h-4 border-l border-line" />
      <AudioButton icon={Undo2} label="Undo audio edit" disabled={busy || !view?.canUndo} onClick={undo} />
      <AudioButton icon={Redo2} label="Redo audio edit" disabled={busy || !view?.canRedo} onClick={redo} />
      <AudioButton icon={Upload} label="Import WAV" disabled={busy || !document} onClick={importAudio}>Import WAV</AudioButton>
      <AudioButton icon={Plus} label="Add audio track" disabled={busy || !document || document.tracks.length >= 32} onClick={addTrack} />
      <span className="ml-auto" />
      <AudioButton icon={Save} label="Export audio project" disabled={busy || !document} onClick={() => { if (document) { void perform(async () => { await window.electronAPI.audioEditor.exportProject(document.id); }); } }} />
      <AudioButton icon={Download} label="Export WAV mix" disabled={busy || !document?.clips.length || !assets.ready} onClick={exportMix}>WAV</AudioButton>
    </div>
    {newOpen && <form className="flex flex-wrap items-end gap-3 border-b border-line bg-surface-2 p-3" onSubmit={(event) => { event.preventDefault(); void create(); }}>
      <AudioField label="Session name"><input aria-label="New audio session name" className={fieldClass} value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} /></AudioField>
      <button type="submit" disabled={busy || !title.trim()} className="rounded bg-primary/15 px-3 py-2 text-xs text-primary disabled:opacity-40">Create session</button>
      <button type="button" onClick={() => setNewOpen(false)} className="px-2 py-2 text-xs text-ink-3">Cancel</button>
    </form>}
    {!document ? <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <Music2 size={30} className="text-primary" /><h2 className="text-base text-ink">A place to arrange sound</h2>
      <p className="max-w-md text-xs leading-relaxed text-ink-3">Layer recordings and generated audio on a shared timeline. Shape the clips, balance the tracks, and export a mix.</p>
      {loading ? <p className="text-xs text-ink-3">Opening session…</p> : <button type="button" onClick={() => setNewOpen(true)} className="rounded bg-primary/15 px-3 py-2 text-xs text-primary">Create audio session</button>}
    </div> : <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1.5">
        <AudioButton icon={transport.playing ? Pause : Play} label={transport.playing ? 'Pause audio' : 'Play audio'} active={transport.playing} disabled={!assets.ready || !document.clips.length} onClick={() => transport.playing ? transport.pause() : void transport.play()} />
        <AudioButton icon={Square} label="Stop audio" onClick={transport.stop} />
        <AudioButton icon={Repeat2} label="Loop playback" active={transport.loop.enabled} onClick={() => transport.setLoop({ ...transport.loop, enabled: !transport.loop.enabled })} />
        <output aria-label="Audio position" className="min-w-[78px] font-mono text-sm tabular-nums text-primary">{audioTime(transport.position)}</output>
        <span className="text-[10px] text-ink-3">/ {audioTime(duration)}</span>
        <span className="mx-1 h-4 border-l border-line" />
        <span className="text-[11px] text-ink-2">{document.tempo} BPM <span className="ml-1 text-ink-3">{document.timeSignature.numerator}/{document.timeSignature.denominator}</span></span>
        <label className="ml-auto flex items-center gap-1 text-[10px] text-ink-3">Snap<select aria-label="Audio snap" className="rounded border border-line bg-surface-2 px-1 py-1 text-[10px] text-ink" value={snap} onChange={(event) => setSnap(Number(event.target.value))}><option value={0}>Off</option><option value={0.25}>¼ beat</option><option value={0.5}>½ beat</option><option value={1}>Beat</option><option value={-1}>Bar</option></select></label>
        <AudioButton icon={ZoomOut} label="Zoom audio out" disabled={zoom <= 8} onClick={() => setZoom(Math.max(8, zoom / 1.5))} />
        <AudioButton icon={ZoomIn} label="Zoom audio in" disabled={zoom >= 320} onClick={() => setZoom(Math.min(320, zoom * 1.5))} />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <AudioTimeline document={document} assets={assets.buffers} position={transport.position} onSeek={transport.seek} zoom={zoom} snap={(snap === -1 ? document.timeSignature.numerator : snap) * 4 / document.timeSignature.denominator} selectedClipId={clipId} selectedTrackId={selectedTrack?.id ?? null}
          onSelectClip={setClipId} onSelectTrack={setTrackId} edit={edit} disabled={busy} loop={transport.loop} />
        <aside className="flex w-[280px] min-w-[280px] shrink-0 flex-col border-l border-line bg-surface-2">
          <div className="flex shrink-0 items-center gap-1 border-b border-line p-1"><AudioButton icon={Music2} label="Audio inspector" active={panel === 'inspector'} onClick={() => setPanel('inspector')}>Inspector</AudioButton><AudioButton icon={Settings2} label="Audio session settings" active={panel === 'session'} onClick={() => setPanel('session')} /><AudioButton icon={Sparkles} label="Audio generation" active={panel === 'generate'} onClick={() => setPanel('generate')} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {panel === 'generate' ? renderGeneration?.(view!, acceptView, { trackId: selectedTrack?.id ?? null, start: transport.position }) ?? <p className="p-3 text-xs text-ink-3">Audio generation is not available in this build.</p>
              : panel === 'session' ? <div className="space-y-3 p-3" key={document.id}>
                <AudioTextField label="Session title" value={document.title} disabled={busy} onCommit={(title) => void edit([{ op: 'set-document', title }])} />
                <NumericField label="Tempo (BPM)" value={document.tempo} min={20} max={300} disabled={busy} onCommit={(tempo) => void edit([{ op: 'set-document', tempo }])} />
                <p className="text-[10px] leading-relaxed text-ink-3">Tempo sets the beat grid. Audio remains at its original speed.</p>
                <div className="grid grid-cols-2 gap-2"><NumericField label="Beats per bar" value={document.timeSignature.numerator} min={1} max={16} disabled={busy} onCommit={(numerator) => void edit([{ op: 'set-document', timeSignature: { ...document.timeSignature, numerator } }])} /><AudioField label="Beat unit"><select aria-label="Beat unit" className={fieldClass} value={document.timeSignature.denominator} disabled={busy} onChange={(event) => void edit([{ op: 'set-document', timeSignature: { ...document.timeSignature, denominator: Number(event.target.value) } }])}>{[2, 4, 8, 16].map((value) => <option key={value} value={value}>{value}</option>)}</select></AudioField></div>
                <NumericField label="Master gain" value={document.masterGain} min={0} max={2} step={0.05} disabled={busy} onCommit={(masterGain) => void edit([{ op: 'set-document', masterGain }])} />
                <div className="border-t border-line pt-3"><p className="mb-2 text-xs text-ink-2">Loop range · seconds</p><div className="grid grid-cols-2 gap-2"><NumericField label="Loop start" value={transport.loop.start} min={0} max={transport.loop.end - 0.25} step={0.25} onCommit={(start) => transport.setLoop({ ...transport.loop, start })} /><NumericField label="Loop end" value={transport.loop.end} min={transport.loop.start + 0.25} max={7200} step={0.25} onCommit={(end) => transport.setLoop({ ...transport.loop, end })} /></div><p className="mt-2 text-[10px] text-ink-3">The loop and playhead are local to this editing session.</p></div>
                <div className="border-t border-line pt-3"><p className="text-[10px] text-ink-3">{document.assets.length} source files · {document.clips.length} clips. Export: stereo PCM16 WAV, 48 kHz, up to ten minutes.</p></div>
                {!!document.assets.length && <details className="border-t border-line pt-3"><summary className="cursor-pointer text-xs text-ink-2">Source files</summary><div className="mt-2 space-y-2">{document.assets.map((asset) => <div key={asset.id} className="border-b border-line pb-2"><p className="truncate text-[11px] text-ink-2" title={asset.name}>{asset.name}</p><p className="text-[10px] text-ink-3">{(asset.sampleRate / 1000).toFixed(1)} kHz · {asset.channels === 1 ? 'Mono' : 'Stereo'} · {audioTime(asset.duration)} · {(asset.bytes / 1024 / 1024).toFixed(1)} MiB</p>{!document.clips.some((clip) => clip.assetId === asset.id) && <button type="button" aria-label={`Remove unused source ${asset.name}`} disabled={busy} className="mt-1 text-[10px] text-danger" onClick={() => void edit([{ op: 'remove-asset', assetId: asset.id }])}>Remove unused source</button>}</div>)}</div></details>}
                <button type="button" className="text-[11px] text-danger" onClick={() => setDeleteOpen(!deleteOpen)}>Delete session…</button>
                {deleteOpen && <div className="space-y-2 rounded border border-danger/30 p-2"><p className="text-[11px] text-ink-2">Delete this session and its source files? This cannot be undone.</p><button type="button" disabled={busy} className="text-xs text-danger" onClick={() => void perform(async () => { transport.stop(); await window.electronAPI.audioEditor.remove(document.id); onDocumentChange(null); setDeleteOpen(false); })}>Delete this audio session</button></div>}
              </div> : <div className="space-y-3 p-3">
                {selectedClip && <div className="space-y-3 border-b border-line pb-3" key={selectedClip.id}>
                  <p className="text-[10px] uppercase tracking-wider text-primary">Clip</p><AudioTextField label="Clip name" value={selectedClip.name} onCommit={(name) => updateClip({ name })} disabled={busy} />
                  <AudioField label="Clip track"><select aria-label="Clip track" className={fieldClass} value={selectedClip.trackId} disabled={busy} onChange={(event) => { updateClip({ trackId: event.target.value }); setTrackId(event.target.value); }}>{document.tracks.map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}</select></AudioField>
                  <div className="grid grid-cols-2 gap-2"><NumericField label="Clip start (s)" value={selectedClip.start} min={0} max={7200 - selectedClip.duration} step={0.01} disabled={busy} onCommit={(start) => updateClip({ start })} /><NumericField label="Source offset (s)" value={selectedClip.offset} min={0} max={selectedAsset ? selectedAsset.duration - selectedClip.duration : undefined} step={0.01} disabled={busy} onCommit={(offset) => updateClip({ offset })} /><NumericField label="Clip duration (s)" value={selectedClip.duration} min={Math.max(0.001, selectedClip.fadeIn + selectedClip.fadeOut)} max={selectedAsset ? Math.min(7200 - selectedClip.start, selectedAsset.duration - selectedClip.offset) : undefined} step={0.01} disabled={busy} onCommit={(duration) => updateClip({ duration })} /><NumericField label="Clip gain" value={selectedClip.gain} min={0} max={2} step={0.05} disabled={busy} onCommit={(gain) => updateClip({ gain })} /><NumericField label="Fade in (s)" value={selectedClip.fadeIn} min={0} max={selectedClip.duration - selectedClip.fadeOut} step={0.01} disabled={busy} onCommit={(fadeIn) => updateClip({ fadeIn })} /><NumericField label="Fade out (s)" value={selectedClip.fadeOut} min={0} max={selectedClip.duration - selectedClip.fadeIn} step={0.01} disabled={busy} onCommit={(fadeOut) => updateClip({ fadeOut })} /></div>
                  <div className="flex items-center gap-1"><AudioButton icon={Scissors} label="Split clip at playhead" disabled={busy || transport.position <= selectedClip.start || transport.position >= selectedClip.start + selectedClip.duration} onClick={split} /><AudioButton icon={Copy} label="Duplicate audio clip" disabled={busy} onClick={duplicate} /><AudioButton icon={Trash2} label="Delete audio clip" disabled={busy} onClick={removeClip} /></div>
                  <p className="text-[10px] text-ink-3">Trim the clip edges or edit its source offset. Original samples are preserved.</p>
                </div>}
                {selectedTrack && <div className="space-y-3" key={selectedTrack.id}>
                  <p className="text-[10px] uppercase tracking-wider text-ink-3">Track</p><AudioTextField label="Track name" value={selectedTrack.name} onCommit={(name) => updateTrack({ name })} disabled={busy} />
                  <div className="grid grid-cols-2 gap-2"><NumericField label="Track gain" value={selectedTrack.gain} min={0} max={2} step={0.05} disabled={busy} onCommit={(gain) => updateTrack({ gain })} /><NumericField label="Track pan" value={selectedTrack.pan} min={-1} max={1} step={0.1} disabled={busy} onCommit={(pan) => updateTrack({ pan })} /></div>
                  <AudioField label="Track color"><input aria-label="Track color" type="color" className="h-7 w-full rounded bg-surface" value={selectedTrack.color} disabled={busy} onChange={(event) => updateTrack({ color: event.target.value })} /></AudioField>
                  <p className="text-[10px] text-ink-3">Gain 1 is unity. Pan −1 is left; +1 is right.</p>
                  <div className="flex items-center gap-1"><AudioButton icon={ArrowUp} label="Move track up" disabled={busy || document.tracks[0].id === selectedTrack.id} onClick={() => reorderTrack(-1)} /><AudioButton icon={ArrowDown} label="Move track down" disabled={busy || document.tracks.at(-1)?.id === selectedTrack.id} onClick={() => reorderTrack(1)} /><AudioButton icon={Trash2} label="Remove track and its clips" disabled={busy} onClick={() => void edit([{ op: 'remove-track', trackId: selectedTrack.id }])} /></div>
                </div>}
                {!selectedClip && <p className="text-[10px] leading-relaxed text-ink-3">Select a waveform to edit its clip. Drag it to move; drag an edge to trim. Hold Alt to bypass snap.</p>}
              </div>}
          </div>
        </aside>
      </div>
      <footer className="flex shrink-0 items-center gap-3 border-t border-line px-3 py-1.5 text-[10px] text-ink-3"><span>{document.tracks.length} tracks · {document.clips.length} clips</span><span>{assets.ready ? 'WAV sources ready' : 'Loading audio…'}</span><span className="ml-auto">Space to play · S to split · Ctrl/Cmd+Z to undo</span></footer>
    </>}
    {exportNote && <p role="status" className="border-t border-line px-3 py-2 text-[11px] text-ink-2">{exportNote}</p>}
    {(error || assets.error || transport.error) && <div className="flex gap-2 border-t border-danger/30 bg-danger/10 px-3 py-2"><p role="alert" className="min-w-0 flex-1 text-xs text-danger">{error || assets.error || transport.error}</p>{error && <button type="button" onClick={() => setError('')} className="text-xs text-ink-3">Dismiss</button>}</div>}
  </div>;
}

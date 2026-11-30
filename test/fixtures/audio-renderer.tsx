import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeAppearance } from '../../renderer/src/appearance';
import { DEFAULT_APPEARANCE } from '../../src/api/appearance';
import { AudioWorkbench } from '../../renderer/src/components/universes/audio/AudioWorkbench';
import { AudioGenerationPanel } from '../../renderer/src/components/universes/audio/AudioGenerationPanel';
import { AudioProfileEditor } from '../../renderer/src/components/universes/audio/AudioProfileEditor';
import { useAudioGeneration } from '../../renderer/src/components/universes/audio/useAudioGeneration';
import { AudioModelRows, audioModelEntries } from '../../renderer/src/components/hub/AudioModelRows';
import { defaultAudioProfiles, validateAudioProfile, validateAudioGenerationRequest, type AudioGenerationAPI, type AudioGenerationKind, type AudioGenerationProfile, type AudioGenerationRequest, type AudioGenerationState } from '../../src/api/audioGeneration';
import type { ProviderConfig } from '../../renderer/src/types';
import { encodeMixWav, renderAudioMix, scheduleArrangement } from '../../renderer/src/components/universes/audio/audioEngine';
import { applyAudioEdits, emptyAudioDocument, newAudioTrack, summarizeAudioDocument, validateAudioDocument, type AudioDocument, type AudioDocumentView, type AudioEditorAPI, type AudioEdit } from '../../src/api/audioEditor';

initializeAppearance({ initial: DEFAULT_APPEARANCE, get: async () => DEFAULT_APPEARANCE,
  update: async (patch) => ({ ...DEFAULT_APPEARANCE, ...patch }), onChanged: () => () => {} });
const clone = <T,>(value: T): T => structuredClone(value);
const documents = new Map<string, { document: AudioDocument; past: AudioDocument[]; future: AudioDocument[] }>();
const listeners = new Set<(event: { documentId: string | null }) => void>();
const exports: { name: string; dataUrl: string }[] = [];
const activities: { playing: boolean; exporting: boolean }[] = [];
const sources = new Map<string, string>();
let projectExport = '';
let serial = 0;
let lateRead: (() => void) | null = null;
let delayRead = false;
let rejectNext = false;
const view = (id: string): AudioDocumentView => { const state = documents.get(id)!; return clone({ document: state.document, canUndo: state.past.length > 0, canRedo: state.future.length > 0 }); };
const announce = (id: string) => listeners.forEach((listener) => listener({ documentId: id }));
const assertRevision = (id: string, revision: number) => { if (documents.get(id)!.document.revision !== revision) { throw new Error('This audio session changed. Refresh before editing.'); } };
const save = (id: string, next: AudioDocument) => { const state = documents.get(id)!; state.past.push(clone(state.document)); state.future = []; state.document = next; announce(id); return view(id); };
const api: AudioEditorAPI = {
  list: async () => [...documents.values()].map((state) => summarizeAudioDocument(state.document)),
  create: async (options) => { const document = emptyAudioDocument(`audio-${++serial}`, options); documents.set(document.id, { document, past: [], future: [] }); announce(document.id); return view(document.id); },
  read: async (id) => { const captured = view(id); if (delayRead) { delayRead = false; await new Promise<void>((resolve) => { lateRead = resolve; }); } return captured; },
  edit: async (id, revision, edits) => {
    assertRevision(id, revision);
    if (rejectNext) { rejectNext = false; throw new Error('Synthetic save failure. Previous arrangement preserved.'); }
    return save(id, applyAudioEdits(documents.get(id)!.document, edits));
  },
  undo: async (id, revision) => { assertRevision(id, revision); const state = documents.get(id)!; const previous = state.past.pop(); if (previous) { state.future.push(clone(state.document)); state.document = { ...previous, revision: revision + 1 }; announce(id); } return view(id); },
  redo: async (id, revision) => { assertRevision(id, revision); const state = documents.get(id)!; const next = state.future.pop(); if (next) { state.past.push(clone(state.document)); state.document = { ...next, revision: revision + 1 }; announce(id); } return view(id); },
  remove: async (id) => { documents.delete(id); listeners.forEach((listener) => listener({ documentId: null })); return [...documents.values()].map((state) => summarizeAudioDocument(state.document)); },
  importAudio: async (id, revision, options) => {
    assertRevision(id, revision);
    const buffer = new AudioBuffer({ length: 48000 * 4, sampleRate: 48000, numberOfChannels: 1 });
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index++) { samples[index] = 0.6 * Math.sin(index / 48000 * Math.PI * 2 * 220) * (0.4 + 0.6 * Math.sin(index / 48000 * Math.PI / 2) ** 2); }
    const assetId = `asset-${(++serial).toString(16).padStart(64, '0')}.wav`;
    const dataUrl = encodeMixWav(buffer).dataUrl; sources.set(assetId, dataUrl);
    const document = clone(documents.get(id)!.document);
    document.assets.push({ id: assetId, name: options.name, frames: buffer.length, duration: 4, sampleRate: 48000, channels: 1, bytes: 44 + buffer.length * 2, format: 'pcm', bitsPerSample: 16 });
    document.clips.push({ id: `clip-${++serial}`, name: options.name, assetId, trackId: options.trackId ?? document.tracks[0].id, start: options.start ?? 0, offset: 0, duration: 4, gain: 1, fadeIn: 0, fadeOut: 0 });
    document.revision++; return save(id, validateAudioDocument(document));
  },
  readAsset: async (_id, assetId) => sources.get(assetId)!,
  importDocument: async (json) => { const project = JSON.parse(json); const document = validateAudioDocument({ ...project.document, id: `audio-${++serial}` }); for (const [id, data] of project.assets) { sources.set(id, data); } documents.set(document.id, { document, past: [], future: [] }); announce(document.id); return view(document.id); },
  exportDocument: async (id) => JSON.stringify({ document: documents.get(id)!.document, assets: [...sources] }),
  chooseAudio: async (id, revision, trackId, start) => api.importAudio(id, revision, { name: 'Orbit pulse', dataUrl: '', trackId, start }),
  importProject: async () => projectExport ? api.importDocument(projectExport) : null,
  exportProject: async (id) => { projectExport = await api.exportDocument(id); return true; },
  exportWav: async (name, dataUrl) => { exports.push({ name, dataUrl }); return true; },
  activity: async (state) => { activities.push(clone(state)); },
  onChanged: (callback) => { listeners.add(callback); return () => listeners.delete(callback); },
};
let generationState: AudioGenerationState = { profiles: defaultAudioProfiles(), jobs: [] };
const requests: AudioGenerationRequest[] = [];
let holdGenerationRead = true;
let releaseGenerationRead: (() => void) | null = null;
const generationListeners = new Set<(state: AudioGenerationState) => void>();
const announceGeneration = () => generationListeners.forEach((listener) => listener(clone(generationState)));
const generation: AudioGenerationAPI = {
  state: async () => { const captured = clone(generationState); if (holdGenerationRead) { holdGenerationRead = false; await new Promise<void>((resolve) => { releaseGenerationRead = resolve; }); } return captured; },
  configure: async (value) => { const profile = validateAudioProfile(value); generationState.profiles[profile.kind] = profile; announceGeneration(); return clone(generationState); },
  start: async (input) => {
    const request = validateAudioGenerationRequest(input); requests.push(clone(input));
    generationState.jobs.unshift({ id: `generation-${++serial}`, request, profile: clone(generationState.profiles[request.kind]), state: 'running', phase: 'loading', progress: 0, createdAt: new Date().toISOString() });
    const captured = clone(generationState); generationState.jobs[0].phase = 'generating'; generationState.jobs[0].progress = 66; announceGeneration();
    await new Promise((resolve) => setTimeout(resolve, 30)); return captured;
  },
  cancel: async (id) => { generationState.jobs.find((job) => job.id === id)!.state = 'cancelled'; announceGeneration(); return clone(generationState); },
  onChanged: (listener) => { generationListeners.add(listener); return () => generationListeners.delete(listener); },
};
const providers = [{ id: 'audio-local', name: 'Local audio server', kind: 'beholdd', baseUrl: 'http://127.0.0.1:6781/v1', models: [], supportsStreaming: false }] as ProviderConfig[];
Object.defineProperty(window, 'electronAPI', { value: { audioEditor: api, audioGeneration: generation, providers: { list: async () => clone(providers) }, onProvidersChanged: () => () => {} } });
let mounted: (value: boolean) => void;
let showModels: (value: boolean) => void;
let placement: { trackId: string | null; start: number } | null = null;
function ModelsFixture() {
  const catalog = useAudioGeneration();
  const [selected, setSelected] = useState<AudioGenerationKind | null>(null);
  const [query, setQuery] = useState('');
  const profile = selected ? catalog.state?.profiles[selected] : null;
  return <div className="grid w-full grid-cols-2 gap-4 bg-surface p-4 text-ink"><div><input aria-label="Audio model filter" className="bg-surface-2 p-2" value={query} onChange={(event) => setQuery(event.target.value)} /><AudioModelRows entries={audioModelEntries(catalog.state?.profiles, providers, 'all', query)} selectedKind={selected} onSelect={setSelected} /></div><div>{profile && <AudioProfileEditor key={selected} profile={profile} providers={providers} save={catalog.configure} onManageConnections={() => {}} />}</div></div>;
}
function Fixture() {
  const [id, setId] = useState<string | null>(null);
  const [open, setOpen] = useState(true); mounted = setOpen;
  const [models, setModels] = useState(false); showModels = setModels;
  return <div style={{ height: '100vh', display: 'flex', minWidth: 0 }}>{models ? <ModelsFixture /> : open && <AudioWorkbench documentId={id} onDocumentChange={setId} renderGeneration={(view, _accept, target) => { placement = target; return <AudioGenerationPanel view={view} placement={target} onManageConnections={() => {}} />; }} />}</div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);

function element(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[aria-label]')].find((entry) => entry.getAttribute('aria-label') === label)
    ?? [...document.querySelectorAll<HTMLElement>('button')].find((entry) => entry.textContent === label);
  if (!found) { throw new Error(`Missing ${label}`); }
  return found;
}
const current = () => documents.get((element('Audio session') as HTMLSelectElement).value)!.document;
const sampleAt = (buffer: AudioBuffer, seconds: number, channel = 0) => buffer.getChannelData(channel)[Math.floor(seconds * buffer.sampleRate)];
async function engineChecks() {
  const source = new AudioBuffer({ numberOfChannels: 1, sampleRate: 48000, length: 48000 * 4 });
  const plane = source.getChannelData(0); plane.fill(0.2, 0, 96000); plane.fill(0.6, 96000);
  const assetId = `asset-${'a'.repeat(64)}.wav`;
  const base = emptyAudioDocument('pcm-test'); base.tracks[0].pan = -1; base.masterGain = 0.5; base.tracks[0].gain = 0.5;
  base.assets.push({ id: assetId, name: 'Step source', sampleRate: 48000, channels: 1, frames: source.length, duration: 4, bytes: 384044, format: 'pcm', bitsPerSample: 16 });
  base.clips.push({ id: 'clip', name: 'Step', trackId: base.tracks[0].id, assetId, start: 0.5, offset: 1.5, duration: 1, gain: 0.8, fadeIn: 0.25, fadeOut: 0.25 });
  const assets = new Map([[assetId, source]]);
  const mix = await renderAudioMix(base, assets);
  const context = new OfflineAudioContext(2, 24000, 48000);
  const disconnect = scheduleArrangement(context, base, assets, context.destination, 0.75, 1.25, 0);
  const seek = await context.startRendering(); disconnect();
  const muted = clone(base); muted.tracks[0].mute = true;
  const muteMix = await renderAudioMix(muted, assets);
  const solo = clone(base); solo.tracks.push({ ...newAudioTrack('other', 'Other'), pan: 1, solo: true });
  solo.clips.push({ ...solo.clips[0], id: 'other-clip', trackId: 'other', start: 0, offset: 0, duration: 1.5, gain: 1, fadeIn: 0, fadeOut: 0 });
  const soloMix = await renderAudioMix(solo, assets);
  const split = applyAudioEdits(base, [{ op: 'split-clip', clipId: 'clip', at: 1, newClipId: 'right' }]);
  const splitMix = await renderAudioMix(split, assets);
  let splitError = 0; for (let i = 0; i < mix.length; i++) { splitError = Math.max(splitError, Math.abs(mix.getChannelData(0)[i] - splitMix.getChannelData(0)[i])); }
  const clipping = new AudioBuffer({ numberOfChannels: 2, sampleRate: 48000, length: 2 });
  clipping.getChannelData(0).set([1.5, -1.5]); clipping.getChannelData(1).set([0.5, -0.5]);
  const encoded = encodeMixWav(clipping); const bytes = Uint8Array.from(atob(encoded.dataUrl.split(',')[1]), (value) => value.charCodeAt(0)); const wav = new DataView(bytes.buffer);
  let capped = false; try { const oversized = clone(base); oversized.clips[0].start = 601; await renderAudioMix(oversized, assets); } catch { capped = true; }
  return { silence: sampleAt(mix, 0.25), fadeIn: sampleAt(mix, 0.625), beforeOffsetStep: sampleAt(mix, 0.9), afterOffsetStep: sampleAt(mix, 1.1), fadeOut: sampleAt(mix, 1.375), panRight: sampleAt(mix, 1.1, 1), seekFirst: sampleAt(seek, 0), seekStep: sampleAt(seek, 0.3), muted: sampleAt(muteMix, 1.1), soloLeft: sampleAt(soloMix, 1.1), soloRight: sampleAt(soloMix, 1.1, 1), splitError, clippedSamples: encoded.clippedSamples, peak: encoded.peak, wav: { channels: wav.getUint16(22, true), rate: wav.getUint32(24, true), bits: wav.getUint16(34, true), samples: [wav.getInt16(44, true), wav.getInt16(46, true), wav.getInt16(48, true), wav.getInt16(50, true)] }, capped };
}
Object.assign(window, { audioSmoke: {
  click: (label: string) => element(label).click(),
  change: (label: string, value: string) => {
    const target = element(label) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const prototype = target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true })); target.dispatchEvent(new Event('change', { bubbles: true }));
  },
  blur: (label: string) => element(label).dispatchEvent(new FocusEvent('focusout', { bubbles: true })),
  point: (label: string, portion = 0.5) => { const rect = element(label).getBoundingClientRect(); return { x: Math.round(rect.left + rect.width * portion), y: Math.round(rect.top + rect.height / 2) }; },
  seek: (time: number) => element('Timeline playhead').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: element('Timeline playhead').getBoundingClientRect().left + time * 80 })),
  selectClip: (id: string) => document.querySelector(`[data-audio-clip="${id}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })),
  waveformPixels: () => { const canvas = document.querySelector<HTMLCanvasElement>('[data-audio-clip] canvas')!; const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data; let pixels = 0; for (let index = 3; index < data.length; index += 4) { if (data[index]) { pixels++; } } return pixels; },
  snapshot: () => ({ document: clone(current()), text: document.body.innerText, documents: documents.size, activities: clone(activities), generation: clone(generationState), requests: clone(requests), progress: document.querySelector('progress')?.value, playing: !!document.querySelector('[aria-label="Pause audio"]'), position: element('Audio position').textContent, placement, exports: exports.map((entry) => ({ name: entry.name, bytes: entry.dataUrl.length })), projectSaved: !!projectExport, viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight } }),
  exportedWav: () => { const bytes = Uint8Array.from(atob(exports.at(-1)!.dataUrl.split(',')[1]), (value) => value.charCodeAt(0)); const view = new DataView(bytes.buffer); let peak = 0; for (let offset = 44; offset < bytes.length; offset += 2) { peak = Math.max(peak, Math.abs(view.getInt16(offset, true))); } return { bytes: bytes.length, channels: view.getUint16(22, true), rate: view.getUint32(24, true), bits: view.getUint16(34, true), peak }; },
  agentEdit: (edits: AudioEdit[]) => { const audio = current(); return api.edit(audio.id, audio.revision, edits); },
  rejectSave: () => { rejectNext = true; },
  delayRead: () => { delayRead = true; announce(current().id); },
  releaseRead: () => { lateRead?.(); lateRead = null; },
  mount: (open: boolean) => mounted(open),
  showModels: (value: boolean) => showModels(value),
  generationEvent: (kind: AudioGenerationKind, patch: Partial<AudioGenerationProfile>) => { generationState.profiles[kind] = { ...generationState.profiles[kind], ...patch }; announceGeneration(); },
  releaseGeneration: () => { releaseGenerationRead?.(); releaseGenerationRead = null; },
  finishGeneration: async () => { const job = generationState.jobs.find((entry) => entry.state === 'running')!; const audio = documents.get(job.request.documentId)!.document; const next = await api.importAudio(audio.id, audio.revision, { name: `Generated ${job.request.kind}`, dataUrl: '', trackId: job.request.trackId, start: job.request.start }); job.clipId = next.document.clips.at(-1)!.id; job.state = 'completed'; job.progress = 100; job.seed = job.request.kind === 'speech' ? undefined : job.request.seed ?? 42; job.seconds = 4; announceGeneration(); },
  activity: () => clone(activities.at(-1)),
  engineChecks,
  reachable: (label: string) => { const node = element(label); node.scrollIntoView({ block: 'nearest' }); const rect = node.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight; },
} });

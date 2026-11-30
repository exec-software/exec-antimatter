import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initializeAppearance } from '../../renderer/src/appearance';
import { DEFAULT_APPEARANCE } from '../../src/api/appearance';
import { ImageWorkbench } from '../../renderer/src/components/universes/image/ImageWorkbench';
import { ImageGenerationPanel } from '../../renderer/src/components/universes/image/ImageGenerationPanel';
import { applyImageEdits, emptyImageDocument, summarizeImageDocument, type ImageDocument, type ImageDocumentView, type ImageEditorAPI } from '../../src/api/imageEditor';
import { defaultImageProfile, validateImageProfile, type ImageGenerationAPI, type ImageGenerationProfile, type ImageGenerationState } from '../../src/api/imageGeneration';
import { useUniverses } from '../../renderer/src/components/universes/useUniverses';
import { BUILT_IN_UNIVERSES } from '../../src/api/universeCatalog';
import { emptyLayout, type UniverseLayoutPatch } from '../../src/api/universes';

initializeAppearance({ initial: DEFAULT_APPEARANCE, get: async () => DEFAULT_APPEARANCE,
  update: async (patch) => ({ ...DEFAULT_APPEARANCE, ...patch }), onChanged: () => () => {} });
const clone = <T,>(value: T): T => structuredClone(value);
const documents = new Map<string, { document: ImageDocument; past: ImageDocument[]; future: ImageDocument[] }>();
const listeners = new Set<(event: { documentId: string | null }) => void>();
const exports: { name: string; dataUrl: string }[] = [];
let projectExport = '';
let importedAsset = '';
let serial = 0;
let lateRead: (() => void) | null = null;
let delayRead = false;
let rejectNext = false;
const view = (id: string): ImageDocumentView => { const state = documents.get(id)!; return clone({ document: state.document, canUndo: state.past.length > 0, canRedo: state.future.length > 0 }); };
const announce = (id: string) => listeners.forEach((listener) => listener({ documentId: id }));
const assertRevision = (id: string, revision: number) => { if (documents.get(id)!.document.revision !== revision) { throw new Error('This image changed. Refresh before editing.'); } };
const api: ImageEditorAPI = {
  list: async () => [...documents.values()].map((state) => summarizeImageDocument(state.document)),
  create: async (options) => { const document = emptyImageDocument(`image-${++serial}`, options); documents.set(document.id, { document, past: [], future: [] }); announce(document.id); return view(document.id); },
  read: async (id) => { const captured = view(id); if (delayRead) { delayRead = false; await new Promise<void>((resolve) => { lateRead = resolve; }); } return captured; },
  edit: async (id, revision, edits) => {
    assertRevision(id, revision);
    if (rejectNext) { rejectNext = false; throw new Error('Synthetic save failure. Previous image preserved.'); }
    const state = documents.get(id)!;
    const next = applyImageEdits(state.document, edits);
    state.past.push(clone(state.document)); state.future = []; state.document = next; announce(id); return view(id);
  },
  undo: async (id, revision) => { assertRevision(id, revision); const state = documents.get(id)!; const previous = state.past.pop(); if (previous) { state.future.push(clone(state.document)); state.document = { ...previous, revision: revision + 1 }; announce(id); } return view(id); },
  redo: async (id, revision) => { assertRevision(id, revision); const state = documents.get(id)!; const next = state.future.pop(); if (next) { state.past.push(clone(state.document)); state.document = { ...next, revision: revision + 1 }; announce(id); } return view(id); },
  remove: async (id) => { documents.delete(id); listeners.forEach((listener) => listener({ documentId: null })); return [...documents.values()].map((state) => summarizeImageDocument(state.document)); },
  importRaster: async (id, revision) => {
    const layer = { id: `imported-layer-${++serial}`, name: 'Imported test image', kind: 'raster' as const, assetId: `asset-${'a'.repeat(64)}.png`, sourceWidth: 32, sourceHeight: 32, width: 32, height: 32, x: 180, y: 180, rotation: 0, opacity: 1, blendMode: 'normal' as const, locked: false, visible: true };
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 32; const context = canvas.getContext('2d')!; context.fillStyle = '#00ff00'; context.fillRect(0, 0, 32, 32); importedAsset = canvas.toDataURL();
    return api.edit(id, revision, [{ op: 'add-layer', layer }]);
  },
  readAsset: async () => importedAsset,
  importDocument: async (json) => { const document = JSON.parse(json) as ImageDocument; document.id = `image-${++serial}`; documents.set(document.id, { document, past: [], future: [] }); announce(document.id); return view(document.id); },
  exportDocument: async (id) => JSON.stringify(documents.get(id)!.document),
  chooseRaster: async (id, revision) => api.importRaster(id, revision, { name: 'Fixture', dataUrl: '' }),
  importProject: async () => projectExport ? api.importDocument(projectExport) : null,
  exportProject: async (id) => { projectExport = await api.exportDocument(id); return true; },
  exportPng: async (name, dataUrl) => { exports.push({ name, dataUrl }); return true; },
  onChanged: (callback) => { listeners.add(callback); return () => listeners.delete(callback); },
};
let generationState: ImageGenerationState = { profile: defaultImageProfile(), jobs: [] };
let releaseGenerationRead: (() => void) | null = null;
let holdGenerationRead = true;
const generationListeners = new Set<(state: ImageGenerationState) => void>();
const announceGeneration = () => generationListeners.forEach((listener) => listener(clone(generationState)));
const generation: ImageGenerationAPI = {
  state: async () => { const captured = clone(generationState); if (holdGenerationRead) { holdGenerationRead = false; await new Promise<void>((resolve) => { releaseGenerationRead = resolve; }); } return captured; },
  configure: async (profile) => { generationState.profile = validateImageProfile(profile); announceGeneration(); return clone(generationState); },
  start: async (request) => {
    generationState.jobs.unshift({ id: `generation-${++serial}`, documentId: request.documentId, prompt: request.prompt, seed: request.seed ?? 42, profile: clone(generationState.profile), state: 'running', phase: 'loading', progress: 0, createdAt: new Date().toISOString() });
    const captured = clone(generationState); generationState.jobs[0].phase = 'generating'; generationState.jobs[0].progress = 66; announceGeneration();
    await new Promise((resolve) => setTimeout(resolve, 30)); return captured;
  },
  cancel: async (id) => { const job = generationState.jobs.find((entry) => entry.id === id)!; job.state = 'cancelled'; announceGeneration(); return clone(generationState); },
  onChanged: (listener) => { generationListeners.add(listener); return () => generationListeners.delete(listener); },
};
const layouts = Object.fromEntries(BUILT_IN_UNIVERSES.map((manifest) => [manifest.id, emptyLayout(manifest.id)]));
const layoutReplies: (() => void)[] = [];
let holdLayoutList = false;
let releaseLayoutList: (() => void) | null = null;
let layoutProbe: ReturnType<typeof useUniverses>;
function LayoutProbe() { layoutProbe = useUniverses(); return null; }
Object.defineProperty(window, 'electronAPI', { value: { imageEditor: api, imageGeneration: generation,
  universes: {
    list: async () => { const captured = BUILT_IN_UNIVERSES.map((manifest) => clone({ manifest, layout: layouts[manifest.id], entitlement: { universeId: manifest.id, state: 'granted', reason: 'Included', grant: null, daysRemaining: null }, root: null })); if (holdLayoutList) { holdLayoutList = false; await new Promise<void>((resolve) => { releaseLayoutList = resolve; }); } return captured; },
    layout: async (id: string, patch: UniverseLayoutPatch) => { const current = layouts[id]; layouts[id] = { ...current, ...clone(patch), open: { ...current.open, ...patch.open }, regions: { ...current.regions, ...patch.regions }, sizes: { ...current.sizes, ...patch.sizes } }; const captured = clone(layouts[id]); await new Promise<void>((resolve) => layoutReplies.push(resolve)); return captured; },
  },
  providers: { list: async () => [{ id: 'image-local', name: 'Local image server', kind: 'beholdd', baseUrl: 'http://127.0.0.1:6781/v1', models: [], supportsStreaming: false }] },
  onProvidersChanged: () => () => {},
} });
let mounted: (value: boolean) => void;
function Fixture() {
  const [id, setId] = useState<string | null>(null);
  const [open, setOpen] = useState(true); mounted = setOpen;
  return <div style={{ height: '100vh' }}><LayoutProbe />{open && <ImageWorkbench documentId={id} onDocumentChange={setId} renderGeneration={(view) => <ImageGenerationPanel view={view} onManageConnections={() => {}} />} />}</div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);

function element(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[aria-label]')].find((entry) => entry.getAttribute('aria-label') === label);
  if (!found) { throw new Error(`Missing ${label}`); }
  return found;
}
const current = () => {
  const id = (element('Image document') as HTMLSelectElement).value;
  return documents.get(id)!.document;
};
Object.assign(window, { imageSmoke: {
  click: (label: string) => element(label).click(),
  layoutPatch: (id: string, patch: UniverseLayoutPatch) => { void layoutProbe.patchLayout(id, patch); },
  layoutSnapshot: (id: string) => clone(layoutProbe.universes?.find((entry) => entry.manifest.id === id)?.layout),
  releaseLayout: (index: number) => { layoutReplies[index](); },
  holdLayoutRefresh: () => { holdLayoutList = true; void layoutProbe.refresh(); },
  releaseLayoutRefresh: () => releaseLayoutList?.(),
  change: (label: string, value: string) => {
    const target = element(label) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const prototype = target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true })); target.dispatchEvent(new Event('change', { bubbles: true }));
  },
  blur: (label: string) => { element(label).dispatchEvent(new FocusEvent('focusout', { bubbles: true })); },
  point: (x: number, y: number) => {
    const rect = document.querySelector<HTMLCanvasElement>('[data-image-canvas]')!.getBoundingClientRect();
    return { x: Math.round(rect.left + x * rect.width / current().width), y: Math.round(rect.top + y * rect.height / current().height) };
  },
  pixel: (x: number, y: number) => [...document.querySelector<HTMLCanvasElement>('[data-image-canvas]')!.getContext('2d')!.getImageData(x, y, 1, 1).data],
  exportedPixel: async (x: number, y: number) => {
    const image = new Image(); image.src = exports[exports.length - 1].dataUrl; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0); return [...context.getImageData(x, y, 1, 1).data];
  },
  snapshot: () => ({ document: clone(current()), text: document.body.innerText, documents: documents.size, generation: clone(generationState), progress: document.querySelector('progress')?.value, exports: exports.map((entry) => ({ name: entry.name, bytes: entry.dataUrl.length })), projectSaved: !!projectExport, viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight } }),
  generationEvent: (patch: Partial<ImageGenerationProfile>) => { generationState.profile = { ...generationState.profile, ...patch }; announceGeneration(); },
  releaseGeneration: () => { releaseGenerationRead?.(); releaseGenerationRead = null; },
  finishGeneration: async () => { const job = generationState.jobs.find((entry) => entry.state === 'running')!; const image = documents.get(job.documentId)!.document; const updated = await api.importRaster(image.id, image.revision, { name: 'Generated layer', dataUrl: '' }); job.state = 'completed'; job.layerId = updated.document.layers.at(-1)!.id; job.progress = 100; announceGeneration(); },
  agentEdit: async (patch: { title?: string; background?: string | null }) => { const image = current(); return api.edit(image.id, image.revision, [{ op: 'set-document', ...patch }]); },
  rejectSave: () => { rejectNext = true; },
  delayRead: () => { delayRead = true; announce(current().id); },
  releaseRead: () => { lateRead?.(); lateRead = null; },
  mount: (open: boolean) => mounted(open),
  reachable: (label: string) => { const node = element(label); node.scrollIntoView({ block: 'nearest' }); const rect = node.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight; },
} });

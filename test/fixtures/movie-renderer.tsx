import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { UniversePage } from '../../renderer/src/components/universes/UniversePage';
import { initializeAppearance } from '../../renderer/src/appearance';
import { DEFAULT_APPEARANCE } from '../../src/api/appearance';
import { BUILT_IN_UNIVERSES, GENERATOR_SPECS } from '../../src/api/universeCatalog';
import { emptyLayout, type UniverseLayoutPatch } from '../../src/api/universes';
import { applyProductionEdits, emptyProduction, summarizeProduction, type Production, type ProductionEdit } from '../../src/api/movie';
import { bindingProblem, emptyBinding, normalizeBinding, normalizeRequest, type GeneratorBinding, type GeneratorJob, type GeneratorOrder, type GeneratorQueueState } from '../../src/api/generators';
import type { ProviderConfig } from '../../renderer/src/types';

initializeAppearance({ initial: DEFAULT_APPEARANCE, get: async () => DEFAULT_APPEARANCE,
  update: async (patch) => ({ ...DEFAULT_APPEARANCE, ...patch }), onChanged: () => () => {} });
const clone = <T,>(value: T): T => structuredClone(value);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const layouts = Object.fromEntries(BUILT_IN_UNIVERSES.map((entry) => [entry.id, emptyLayout(entry.id)]));
layouts.movie.open = { brief: false, shots: false, viewer: false, inspector: false, timeline: false, generate: true, queue: true };
layouts.movie.sizes = { right: 440 };
const bindings: Record<string, GeneratorBinding> = {};
const originalProviders: ProviderConfig[] = [
  { id: 'beholdd-local', name: 'Desktop Beholdd', kind: 'beholdd', baseUrl: 'http://127.0.0.1:9411/v1', models: [], credentialConfigured: false, supportsStreaming: true },
  { id: 'beholdd-studio', name: 'Studio Beholdd', kind: 'beholdd', baseUrl: 'https://studio.example.invalid/v1', models: [], credentialConfigured: true, supportsStreaming: true },
  { id: 'hosted-chat', name: 'Hosted chat', kind: 'openai', baseUrl: 'https://chat.example.invalid/v1', models: [], credentialConfigured: true, supportsStreaming: true },
];
let providers = clone(originalProviders);
const providerListeners = new Set<(event: { at: number }) => void>();
let delaySourceRead = false;
let releaseSourceRead: (() => void) | null = null;
const productions: Record<string, Production> = {};
const queueListeners = new Set<(state: GeneratorQueueState) => void>();
const movieListeners = new Set<(event: { productionId: string | null }) => void>();
const orders: GeneratorOrder[] = [], bindingWrites: unknown[] = [], adoptions: unknown[] = [], edits: unknown[] = [];
let queue: GeneratorQueueState = { revision: 0, jobs: [], oneOffs: [] };
let nextId = 0, navigated = '', mounted: (next: boolean) => void;
let failBindingSave = false, failProductionSave = false;
let initialRead: (() => void) | null = null;
let delayInitialRead = true;
const generatorViews = () => GENERATOR_SPECS.map((spec) => {
  const binding = bindings[spec.id] ?? emptyBinding(spec.id);
  const problem = bindingProblem(spec, binding) ?? (spec.adapter === 'beholdd-video' && !providers.some((source) => source.id === binding.sourceId && source.kind === 'beholdd')
    ? 'The selected Beholdd connection is unavailable.' : null);
  return clone({ spec, binding, problem });
});
const announceQueue = () => {
  queue.revision++;
  queueListeners.forEach((callback) => callback(clone(queue)));
};
const announceMovie = (productionId: string | null) => movieListeners.forEach((callback) => callback({ productionId }));
const queueJob = (order: GeneratorOrder): GeneratorJob => ({
  id: `job-${++nextId}`, shotId: order.shotId ?? null, productionId: order.productionId ?? null,
  label: order.label ?? order.prompt, generatorId: order.generatorId, state: 'queued', progress: -1,
  request: normalizeRequest({ ...order, fps: 24 })!, outputPath: null, notes: [], seed: 123,
  error: null, queuedAt: Date.now(), startedAt: null, finishedAt: null,
});
const entitlement = (id: string) => ({ universeId: id, state: 'granted' as const, reason: 'Included', grant: null, daysRemaining: null });
const api = {
  providers: { list: async () => {
    const captured = clone(providers);
    if (delaySourceRead) { delaySourceRead = false; await new Promise<void>((resolve) => { releaseSourceRead = resolve; }); }
    return captured;
  } },
  onProvidersChanged: (callback: (event: { at: number }) => void) => { providerListeners.add(callback); return () => providerListeners.delete(callback); },
  universes: {
    list: async () => BUILT_IN_UNIVERSES.map((manifest) => clone({ manifest, layout: layouts[manifest.id], entitlement: entitlement(manifest.id), root: '/fixture/universes' })),
    layout: async (id: string, patch: UniverseLayoutPatch) => {
      const current = layouts[id];
      layouts[id] = { ...current, ...clone(patch),
        open: { ...current.open, ...patch.open }, regions: { ...current.regions, ...patch.regions }, sizes: { ...current.sizes, ...patch.sizes } };
      return clone(layouts[id]);
    },
    entitlements: async () => BUILT_IN_UNIVERSES.map((entry) => entitlement(entry.id)),
    installLicence: async () => entitlement('movie'), removeLicence: async () => entitlement('movie'),
    generators: async () => generatorViews(),
    bindGenerator: async (id: string, patch: Partial<GeneratorBinding>) => {
      bindingWrites.push(clone({ id, patch }));
      await delay(70);
      if (failBindingSave) { failBindingSave = false; throw new Error('Synthetic generator save failure'); }
      bindings[id] = normalizeBinding({ ...bindings[id], ...patch }, id);
      return generatorViews();
    },
    jobs: async () => {
      const captured = clone(queue);
      if (delayInitialRead) {
        delayInitialRead = false;
        await new Promise<void>((resolve) => { initialRead = resolve; });
      }
      return captured;
    },
    queue: async (order: GeneratorOrder) => {
      orders.push(clone(order));
      const view = generatorViews().find((entry) => entry.spec.id === order.generatorId);
      if (!view || view.problem) throw new Error(view?.problem ?? 'Unknown generator');
      const job = queueJob(order);
      queue.jobs.unshift(job);
      announceQueue();
      const older = clone(queue);
      job.state = 'running'; job.progress = 0.67; job.startedAt = Date.now();
      announceQueue();
      // A newer event overtakes the invocation response, as real IPC may do.
      await delay(80);
      return older;
    },
    cancel: async (id: string) => {
      const job = queue.jobs.find((entry) => entry.id === id)!;
      job.state = 'cancelled'; job.finishedAt = Date.now(); announceQueue(); return clone(queue);
    },
    clearFinished: async () => { queue.jobs = queue.jobs.filter((entry) => entry.state === 'queued' || entry.state === 'running'); announceQueue(); return clone(queue); },
    removeOneOff: async (id: string) => { queue.oneOffs = queue.oneOffs.filter((take) => take.id !== id); announceQueue(); return clone(queue); },
    adoptOneOff: async (takeId: string, productionId: string) => {
      const oneOff = queue.oneOffs.find((take) => take.id === takeId)!;
      adoptions.push({ takeId, productionId });
      const id = `shot-${++nextId}`, take = { ...oneOff, id: `take-${nextId}`, path: `copied-${oneOff.path}`, audio: false,
        seed: oneOff.seed ?? undefined, author: { kind: 'generator' as const, name: 'Fixture generator' } };
      productions[productionId] = applyProductionEdits(productions[productionId], [
        { op: 'add-shot', shot: { id, slug: oneOff.label, intent: '', prompt: oneOff.prompt, seconds: oneOff.seconds, takes: [take], selectedTakeId: take.id,
          author: { kind: 'person' }, at: oneOff.at } },
        { op: 'cut-insert', shotId: id, before: null },
      ]);
      announceMovie(productionId); return clone(productions[productionId]);
    },
    onQueueChanged: (callback: (state: GeneratorQueueState) => void) => { queueListeners.add(callback); return () => queueListeners.delete(callback); },
  },
  movie: {
    list: async () => Object.values(productions).map(summarizeProduction),
    create: async (title: string) => {
      const created = emptyProduction(`prod-${++nextId}`, title); productions[created.id] = created;
      announceMovie(created.id); return clone(created);
    },
    read: async (id: string) => clone(productions[id]),
    edit: async (id: string, changes: ProductionEdit[]) => {
      edits.push(clone({ id, changes })); await delay(70);
      if (failProductionSave) { failProductionSave = false; throw new Error('Synthetic production save failure'); }
      productions[id] = applyProductionEdits(productions[id], changes);
      announceMovie(id); return clone(productions[id]);
    },
    remove: async (id: string) => { delete productions[id]; announceMovie(id); return Object.values(productions).map(summarizeProduction); },
    onChanged: (callback: (event: { productionId: string | null }) => void) => { movieListeners.add(callback); return () => movieListeners.delete(callback); },
  },
};
window.electronAPI = api as unknown as typeof window.electronAPI;
function Fixture() {
  const [show, setShow] = useState(true); mounted = setShow;
  return <div className="flex h-screen min-h-0 flex-col bg-surface text-ink">{show
    ? <UniversePage onLeave={() => setShow(false)} onOpenPage={(page) => { navigated = page; }} />
    : <p>Workbench closed</p>}</div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);

const field = (label: string) => {
  const elements = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select')];
  const element = elements.find((item) => item.getAttribute('aria-label') === label || item.id === label || item.getAttribute('placeholder') === label);
  if (!element || element.disabled) throw new Error(`Field unavailable: ${label}`);
  return element;
};
Object.assign(window, { movieSmoke: {
  reachable: async (label: string) => {
    const element = [...document.querySelectorAll<HTMLElement>('button, input, textarea, select, video')].find((entry) =>
      entry.getAttribute('aria-label') === label || entry.title === label || entry.id === label || entry.textContent?.trim() === label);
    if (!element) throw new Error(`Control unavailable: ${label}`);
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const rect = element.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { label, visible: rect.width > 0 && rect.height > 0 && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && !!hit && element.contains(hit),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, viewport: { width: innerWidth, height: innerHeight } };
  },
  failNextBindingSave: () => { failBindingSave = true; },
  failNextProductionSave: () => { failProductionSave = true; },
  delayNextSourceRead: () => { delaySourceRead = true; },
  releaseSourceRead: () => { releaseSourceRead?.(); releaseSourceRead = null; },
  removeSource: (sourceId: string) => { providers = providers.filter((source) => source.id !== sourceId); providerListeners.forEach((callback) => callback({ at: Date.now() })); },
  restoreSources: () => { providers = clone(originalProviders); providerListeners.forEach((callback) => callback({ at: Date.now() })); },
  renameSource: (sourceId: string, name: string, baseUrl: string) => { providers = providers.map((source) => source.id === sourceId ? { ...source, name, baseUrl } : source); providerListeners.forEach((callback) => callback({ at: Date.now() })); },
  mount: (show: boolean) => mounted(show),
  click: (label: string) => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button,summary')];
    const button = buttons.find((entry) => entry.getAttribute('aria-label') === label || entry.title === label || entry.textContent?.trim() === label);
    if (!button || button.disabled) throw new Error(`Button unavailable: ${label}`);
    button.click();
  },
  chooseUniverse: (name: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.textContent?.trim().startsWith(name) && entry.querySelector('span span'));
    if (!button) throw new Error(`Universe unavailable: ${name}`); button.click();
  },
  change: (label: string, value: string) => {
    const element = field(label);
    const proto = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  },
  toggle: (label: string) => {
    let element: HTMLInputElement | undefined;
    for (const item of document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      if (item.getAttribute('aria-label') === label || item.id === label || item.closest('label')?.textContent?.trim() === label) element = item;
    }
    if (!element || element.disabled) throw new Error(`Toggle unavailable: ${label}`); element.click();
  },
  initialEvent: () => {
    const job = queueJob({ generatorId: 'wan-2-2-comfy', prompt: 'Newer queue event' });
    job.state = 'running'; job.progress = 0.74; queue.jobs = [job]; announceQueue();
  },
  releaseInitial: () => { initialRead?.(); initialRead = null; },
  resetQueue: () => { queue.jobs = []; queue.oneOffs = []; announceQueue(); },
  seedOlderOneOffs: (count: number) => {
    const source = queue.oneOffs[0];
    if (!source) throw new Error('Generate a clip before seeding its library');
    for (let index = 1; index <= count; index++) queue.oneOffs.push({ ...source, id: `older-${index}`, path: `older-${index}.mp4`, label: `Older clip ${index}` });
    announceQueue();
  },
  finish: () => {
    const job = queue.jobs.find((entry) => entry.state === 'running')!;
    job.state = 'done'; job.progress = 1; job.outputPath = `${job.id}.mp4`; job.finishedAt = Date.now();
    if (!job.productionId) queue.oneOffs.unshift({ id: `oneoff-${job.id}`, path: job.outputPath, label: job.label, prompt: job.request.prompt,
      seconds: job.request.seconds, width: job.request.width, height: job.request.height, seed: job.seed, generatorId: job.generatorId, at: new Date().toISOString() });
    announceQueue();
  },
  snapshot: () => ({ generatorNames: Object.fromEntries(GENERATOR_SPECS.map((spec) => [spec.id, spec.name])), text: document.body.innerText, queue: clone(queue), bindings: clone(bindings), bindingWrites: clone(bindingWrites),
    orders: clone(orders), productions: clone(productions), adoptions: clone(adoptions), edits: clone(edits), navigated,
    forms: Object.fromEntries([...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input,select,textarea')]
      .map((item) => [item.getAttribute('aria-label') || item.id || item.getAttribute('placeholder'), { value: item.value, disabled: item.disabled, checked: 'checked' in item ? item.checked : undefined,
        options: item.tagName === 'SELECT' ? [...(item as HTMLSelectElement).options].map((option) => ({ value: option.value, label: option.text, disabled: option.disabled })) : undefined }])),
    videoSources: [...document.querySelectorAll('video')].map((video) => video.getAttribute('src')),
    visibleOneOffs: [...document.querySelectorAll('[data-one-off-id]')].map((entry) => entry.getAttribute('data-one-off-id')),
    viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight },
  }),
} });

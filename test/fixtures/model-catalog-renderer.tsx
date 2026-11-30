import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ModelLibrary } from '../../renderer/src/components/hub/ModelLibrary';
import { initializeAppearance } from '../../renderer/src/appearance';
import { DEFAULT_APPEARANCE } from '../../src/api/appearance';
import type { Model, ModelChoice, ModelMetadataPatch, ProviderConfig } from '../../renderer/src/types';
import type { ModelWorkloadsView, WorkloadSettings } from '../../src/api/modelWorkloads';
import type { ModelRuntimeProfilePatch, ModelRuntimeProfileState } from '../../src/api/modelRuntimeProfiles';
import { GENERATOR_SPECS } from '../../src/api/universeCatalog';
import { bindingProblem, emptyBinding, normalizeBinding, type GeneratorBinding } from '../../src/api/generators';
import { defaultImageProfile, validateImageProfile, type ImageGenerationProfile, type ImageGenerationState } from '../../src/api/imageGeneration';
import { defaultAudioProfiles, validateAudioProfile, type AudioGenerationProfile, type AudioGenerationState } from '../../src/api/audioGeneration';

initializeAppearance({ initial: DEFAULT_APPEARANCE, get: async () => DEFAULT_APPEARANCE, onChanged: () => () => {} });
const clone = <T,>(value: T): T => structuredClone(value);
const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 25));
const ids = { local: 'Fixture-Coder-Q8_0.gguf', hosted: 'Fixture-Coder-FP16', mesh: 'Mesh-Coder' };
let providers: ProviderConfig[] = [
  { id: 'local', name: 'Local engine', kind: 'beholdd', baseUrl: 'http://127.0.0.1:9411/v1', supportsStreaming: true, credentialConfigured: false,
    models: [{ id: ids.local, name: 'Fixture Coder Q8_0', quantization: 'Q8_0', contextWindow: 131072 }] },
  { id: 'hosted', name: 'Hosted gateway', kind: 'openai', baseUrl: 'https://inference.example.invalid/v1', supportsStreaming: true, credentialConfigured: true,
    models: [{ id: ids.hosted, name: 'Fixture Coder FP16', quantization: 'FP16', contextWindow: 131072 }] },
  { id: 'mesh', name: 'Distributed engine', kind: 'beholdd', baseUrl: 'http://127.0.0.1:9412/v1', supportsStreaming: true, credentialConfigured: false,
    models: [{ id: ids.mesh, name: 'Mesh Coder', deployment: 'distributed', contextWindow: 131072 }] },
];
const views: Record<string, ModelWorkloadsView> = {
  local: { providerId: 'local', modelId: ids.local, defaultId: 'balanced', workloads: [
    { id: 'balanced', name: 'Balanced', description: 'General coding', settings: { instructions: 'Keep changes focused.', contextTokens: 32768 } },
    { id: 'team', name: 'Team', description: 'Distributed requests', settings: { nodes: ['worker.example.invalid:5001'], instructions: 'Coordinate the team.' } },
  ] },
  hosted: { providerId: 'hosted', modelId: ids.hosted, defaultId: 'remote', workloads: [
    { id: 'remote', name: 'Remote default', description: 'Hosted requests', settings: { instructions: 'Review before changing.' } },
  ] },
  mesh: { providerId: 'mesh', modelId: ids.mesh, defaultId: 'sharded', workloads: [
    { id: 'sharded', name: 'Sharded', description: '', settings: { nodes: ['shard.example.invalid:5001'] } },
  ] },
};
const weights = { q8: '/fixture/Fixture-Coder-Q8_0.gguf', q4: '/fixture/Fixture-Coder-Q4_K_M.gguf' };
const runtimes: Record<string, ModelRuntimeProfileState> = Object.fromEntries(providers.map((source) => [source.id, {
  sourceId: source.id, modelId: source.models[0].id, supported: source.id === 'local', captured: source.id === 'local',
  reason: source.id === 'local' ? undefined : 'The connection manages its own runtime.', busy: false, applying: false,
  profiles: source.id === 'local' ? [
    { id: 'baseline', name: 'Original', baseline: true, contextTokens: 32768, parallel: 1, modelPath: weights.q8, createdAt: 1, updatedAt: 1 },
    { id: 'throughput', name: 'Throughput', baseline: false, contextTokens: 16384, parallel: 4, modelPath: weights.q8, createdAt: 2, updatedAt: 2 },
  ] : [], activeProfileId: source.id === 'local' ? 'baseline' : null,
  actual: source.id === 'local' ? { contextTokens: 32768, parallel: 1, modelPath: weights.q8 } : null,
  quantizations: source.id === 'local' ? [
    { quant: 'Q8_0', path: weights.q8, bytes: 32e9, shards: 1 }, { quant: 'Q4_K_M', path: weights.q4, bytes: 18e9, shards: 1 },
  ] : [],
}]));
const calls: Array<{ action: string; args: unknown[] }> = [];
const record = (action: string, ...args: unknown[]) => calls.push({ action, args: clone(args) });
let choice: ModelChoice = { providerId: 'local', modelId: ids.local, workloadId: 'balanced' };
let nextId = 0, failSave = false, failActivation = false, holdActivation = false;
const bindings: Record<string, GeneratorBinding> = {};
const generatorViews = () => GENERATOR_SPECS.map((spec) => {
  const binding = bindings[spec.id] ?? emptyBinding(spec.id);
  return clone({ spec, binding, problem: bindingProblem(spec, binding) });
});
let mediaReads = 0;
let imageReads = 0;
let audioReads = 0;
const audioState: AudioGenerationState = { profiles: defaultAudioProfiles(), jobs: [] };
const audioListeners = new Set<(state: AudioGenerationState) => void>();
let imageState: ImageGenerationState = { profile: defaultImageProfile(), jobs: [] };
const imageListeners = new Set<(state: ImageGenerationState) => void>();
let holdImageRead = false;
let releaseImageRead: (() => void) | null = null;
let failImageSave = false;
const announceImage = () => imageListeners.forEach((listener) => listener(clone(imageState)));
let changeAssignmentOnly: (next: boolean) => void = () => {};
let remountLibrary: () => void = () => {};
let holdMediaRead = false;
let releaseMediaRead: (() => void) | null = null;
let releaseActivation: (() => void) | null = null;
let announceProviders: (next: ProviderConfig[]) => void = () => {};
const changeModel = (sourceId: string, modelId: string, patch: Partial<Model>) => {
  providers = providers.map((source) => source.id !== sourceId ? source : { ...source,
    models: source.models.map((model) => model.id !== modelId ? model : { ...model, ...clone(patch) }) });
  announceProviders(providers);
  return providers.find((source) => source.id === sourceId)!;
};
const scoped = (sourceId: string, modelId: string) => {
  if (!views[sourceId] || views[sourceId].modelId !== modelId) throw new Error('Unexpected fixture scope.');
  return views[sourceId];
};
const api = {
  audioGeneration: {
    state: async () => { audioReads++; return clone(audioState); },
    configure: async (profile: AudioGenerationProfile) => { record('audio:configure', profile); await delay(); audioState.profiles[profile.kind] = validateAudioProfile(profile); audioListeners.forEach((listener) => listener(clone(audioState))); return clone(audioState); },
    onChanged: (callback: (state: AudioGenerationState) => void) => { audioListeners.add(callback); return () => audioListeners.delete(callback); },
  },
  imageGeneration: {
    state: async () => { imageReads++; const captured = clone(imageState); if (holdImageRead) { holdImageRead = false; await new Promise<void>((resolve) => { releaseImageRead = resolve; }); } return captured; },
    configure: async (profile: ImageGenerationProfile) => { record('image:configure', profile); await delay(); if (failImageSave) { failImageSave = false; throw new Error('Synthetic image profile failure.'); } imageState.profile = validateImageProfile(profile); announceImage(); return clone(imageState); },
    onChanged: (callback: (state: ImageGenerationState) => void) => { imageListeners.add(callback); return () => imageListeners.delete(callback); },
  },
  universes: {
    generators: async () => {
      mediaReads++; const captured = generatorViews();
      if (holdMediaRead) { holdMediaRead = false; await new Promise<void>((resolve) => { releaseMediaRead = resolve; }); }
      return captured;
    },
    bindGenerator: async (id: string, patch: Partial<GeneratorBinding>) => {
      record('generator:bind', id, patch); await delay();
      bindings[id] = normalizeBinding({ ...bindings[id], ...patch }, id);
      return generatorViews();
    },
  },
  model: { get: async () => clone(choice) },
  residency: { list: async () => providers.map((source) => ({ sourceId: source.id, supported: true, canUnload: true, models: [] })) },
  nodes: { list: async () => { record('nodes:list'); await delay(); return [{
    key: 'worker-a.example.invalid:5001', name: 'Worker A', host: 'worker-a.example.invalid', port: 5001,
    reachable: true, probedAt: 1, startable: false, recipes: [], models: [ids.local], local: false,
    memoryFree: 48 * 1024 ** 3, memoryTotal: 64 * 1024 ** 3, capacityFrom: 'agent', paired: true, checkpoints: [], agentError: null,
  }]; } },
  listProfiles: async () => ({ profiles: [], selectedId: null }),
  providers: {
    orderGet: async () => ({ order: [] }), orderSet: async (order: string[]) => ({ order }),
    updateModel: async (sourceId: string, modelId: string, patch: ModelMetadataPatch) => {
      record('metadata:update', sourceId, modelId, patch); scoped(sourceId, modelId); await delay();
      const normalized = Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === null ? undefined : value]));
      return clone(changeModel(sourceId, modelId, normalized));
    },
  },
  modelWorkloads: {
    list: async (sourceId: string, modelId: string) => { await delay(); return clone(scoped(sourceId, modelId)); },
    resolve: async () => ({ contextTokens: 131072, maxOutputTokens: 8192, maxToolCallsPerMessage: 30, instructions: '', compaction: 'summarize' }),
    create: async (sourceId: string, modelId: string, input: { name: string; description?: string; settings?: WorkloadSettings }) => {
      record('workload:create', sourceId, modelId, input); await delay();
      const view = scoped(sourceId, modelId);
      const workload = { id: `created-${++nextId}`, name: input.name, description: input.description ?? '', settings: clone(input.settings ?? {}) };
      view.workloads.push(workload); if (!view.defaultId) view.defaultId = workload.id;
      return clone(view);
    },
    update: async (sourceId: string, modelId: string, id: string, patch: { name?: string; description?: string; settings?: WorkloadSettings }) => {
      record('workload:update', sourceId, modelId, id, patch); await delay();
      if (failSave) { failSave = false; throw new Error('Synthetic profile save failure; draft is preserved.'); }
      const view = scoped(sourceId, modelId), profile = view.workloads.find((entry) => entry.id === id);
      if (!profile) throw new Error('Unknown fixture workload.'); Object.assign(profile, clone(patch)); return clone(view);
    },
    remove: async (sourceId: string, modelId: string, id: string) => {
      record('workload:remove', sourceId, modelId, id); const view = scoped(sourceId, modelId);
      view.workloads = view.workloads.filter((entry) => entry.id !== id); return clone(view);
    },
    setDefault: async (sourceId: string, modelId: string, id: string) => {
      record('workload:default', sourceId, modelId, id); const view = scoped(sourceId, modelId); view.defaultId = id; return clone(view);
    },
    activate: async (providerId: string, modelId: string, workloadId?: string) => {
      record('activate:start', providerId, modelId, workloadId);
      if (holdActivation) await new Promise<void>((resolve) => { releaseActivation = resolve; }); else await delay();
      releaseActivation = null;
      if (failActivation) { failActivation = false; record('activate:failed'); throw new Error('Synthetic engine verification failure.'); }
      const workload = scoped(providerId, modelId).workloads.find((entry) => entry.id === workloadId);
      if (!workload) throw new Error('Unknown activation profile.');
      if (workload.settings.runtimeProfileId) {
        const state = runtimes[providerId], runtime = state.profiles.find((entry) => entry.id === workload.settings.runtimeProfileId);
        if (!runtime) throw new Error('Missing linked fixture runtime.');
        state.activeProfileId = runtime.id; state.actual = { contextTokens: runtime.contextTokens, parallel: runtime.parallel, modelPath: runtime.modelPath };
      }
      choice = { providerId, modelId, workloadId }; record('activate:complete', choice); return clone(choice);
    },
  },
  modelRuntimeProfiles: {
    state: async (sourceId: string, modelId: string) => { scoped(sourceId, modelId); await delay(); return clone(runtimes[sourceId]); },
    copy: async (sourceId: string, modelId: string, id: string) => {
      record('runtime:copy', sourceId, modelId, id); scoped(sourceId, modelId); await delay();
      const state = runtimes[sourceId], original = state.profiles.find((entry) => entry.id === id);
      if (!original) throw new Error('Unknown fixture runtime.');
      state.profiles.push({ ...clone(original), id: `runtime-copy-${++nextId}`, name: `${original.name} copy`, baseline: false }); return clone(state);
    },
    update: async (sourceId: string, modelId: string, id: string, patch: ModelRuntimeProfilePatch) => {
      record('runtime:update', sourceId, modelId, id, patch); scoped(sourceId, modelId); await delay();
      const state = runtimes[sourceId], profile = state.profiles.find((entry) => entry.id === id);
      if (!profile || profile.baseline || id === state.activeProfileId) throw new Error('Cannot edit an active or original runtime.');
      const { modelPath, ...rest } = patch; Object.assign(profile, clone(rest));
      if (modelPath === null) delete profile.modelPath; else if (modelPath !== undefined) profile.modelPath = modelPath;
      return clone(state);
    },
    remove: async (sourceId: string, modelId: string, id: string) => {
      record('runtime:remove', sourceId, modelId, id); scoped(sourceId, modelId);
      const state = runtimes[sourceId]; state.profiles = state.profiles.filter((entry) => entry.id !== id); return clone(state);
    },
    apply: async (...args: unknown[]) => { record('runtime:apply', ...args); throw new Error('Renderer must activate the complete profile through the host.'); },
    onChanged: () => () => {},
  },
};
window.electronAPI = api as unknown as Window['electronAPI'];
function Fixture() {
  const [current, setCurrent] = useState(choice);
  const [sources, setSources] = useState(providers);
  const [assignmentOnly, setAssignmentOnly] = useState(false);
  const [libraryKey, setLibraryKey] = useState(0);
  changeAssignmentOnly = setAssignmentOnly;
  remountLibrary = () => setLibraryKey((previous) => previous + 1);
  announceProviders = setSources;
  return <main className="flex h-screen min-h-0 flex-col bg-surface text-ink"><ModelLibrary key={libraryKey} assignmentOnly={assignmentOnly} providers={sources}
    providerId={current.providerId} modelId={current.modelId}
    onOpenSettings={() => record('settings')}
    onUseModel={(providerId, modelId, workloadId) => { record('onUseModel', providerId, modelId, workloadId); setCurrent({ providerId, modelId, workloadId }); }} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);

const controls = () => [...document.querySelectorAll<HTMLElement>('button, input, textarea, select, summary')];
const control = (label: string) => {
  const element = controls().find((item) => item.getAttribute('aria-label') === label || item.id === label || item.textContent?.trim() === label);
  if (!element || ('disabled' in element && element.disabled)) throw new Error(`Control unavailable: ${label}`);
  return element;
};
Object.assign(window, { modelCatalogSmoke: {
  assignmentOnly: (value: boolean) => changeAssignmentOnly(value),
  remount: () => remountLibrary(),
  holdNextMediaRead: () => { holdMediaRead = true; },
  releaseMediaRead: () => { if (!releaseMediaRead) throw new Error('No media read is pending.'); releaseMediaRead(); releaseMediaRead = null; },
  holdNextImageRead: () => { holdImageRead = true; },
  releaseImageRead: () => { if (!releaseImageRead) throw new Error('No image read pending.'); releaseImageRead(); releaseImageRead = null; },
  imageProfileEvent: (patch: Partial<ImageGenerationProfile>) => { imageState.profile = { ...imageState.profile, ...patch }; announceImage(); },
  failNextImageSave: () => { failImageSave = true; },
  click: (label: string) => control(label).click(),
  scrollTop: () => {
    document.querySelector('main > div')?.scrollTo({ top: 0 });
    document.querySelector('[role="tree"]')?.parentElement?.scrollTo({ top: 0 });
  },
  open: (label: string) => { const summary = control(label); if (summary.tagName !== 'SUMMARY') throw new Error(`Expected a section: ${label}`); (summary.parentElement as HTMLDetailsElement).open = true; },
  change: (label: string, value: string) => {
    const element = control(label);
    const proto = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  },
  key: (label: string, key: string) => control(label).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
  sourceRefresh: (sourceId: string, patch: Partial<Model>) => changeModel(sourceId, ids[sourceId as keyof typeof ids], patch),
  runtimeBusy: (busy: boolean) => { runtimes.local.busy = busy; },
  toggleNode: (name: string) => {
    const node = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((entry) => entry.closest('label')?.textContent?.includes(name));
    if (!node || node.disabled) throw new Error(`Node unavailable: ${name}`); node.click();
  },
  reachable: async (label: string) => {
    const element = control(label); element.scrollIntoView({ block: 'center', inline: 'nearest' });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const rect = element.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { label, visible: rect.width > 0 && rect.height > 0 && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && !!hit && element.contains(hit),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, viewport: { width: innerWidth, height: innerHeight } };
  },
  failNextSave: () => { failSave = true; },
  activation: (hold: boolean, fail = false) => { holdActivation = hold; failActivation = fail; },
  releaseActivation: () => { if (!releaseActivation) throw new Error('No activation is pending.'); releaseActivation(); },
  snapshot: () => ({ ids, weights, calls: clone(calls), choice: clone(choice), views: clone(views), runtimes: clone(runtimes), providers: clone(providers), generators: generatorViews(), mediaReads, imageReads, imageState: clone(imageState), audioReads, audioState: clone(audioState), text: document.body.innerText,
    audioRoots: [...document.querySelectorAll('[data-audio-root]')].map((entry) => entry.getAttribute('data-audio-root')),
    audioEditors: [...document.querySelectorAll('[data-audio-profile]')].map((entry) => entry.getAttribute('data-audio-profile')),
    imageRoots: [...document.querySelectorAll('[data-image-root]')].map((entry) => entry.getAttribute('data-image-root')),
    imageEditors: [...document.querySelectorAll('[data-image-profile]')].map((entry) => entry.getAttribute('data-image-profile')),
    roots: [...document.querySelectorAll('[data-model-root]')].map((entry) => ({ id: entry.getAttribute('data-model-root'), text: entry.textContent })),
    editors: [...document.querySelectorAll('[data-model-profile]')].map((entry) => entry.getAttribute('data-model-profile')),
    mediaEditors: [...document.querySelectorAll('[data-media-profile]')].map((entry) => entry.getAttribute('data-media-profile')),
    routingCards: document.querySelectorAll('[data-profile]').length,
    buttons: controls().filter((entry) => entry.tagName === 'BUTTON').map((entry) => ({ label: entry.getAttribute('aria-label') || entry.textContent?.trim(), disabled: (entry as HTMLButtonElement).disabled })),
    forms: Object.fromEntries([...document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input,select,textarea')]
      .map((item) => [item.getAttribute('aria-label') || item.id || item.getAttribute('placeholder'), { value: item.value, disabled: item.disabled, checked: 'checked' in item ? item.checked : undefined }])),
    viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight },
  }),
} });

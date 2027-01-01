import type { ModelWorkload, ModelWorkloadsView, WorkloadSettings } from '../../../../src/api/modelWorkloads';
import type { ModelRuntimeProfile, ModelRuntimeProfileState } from '../../../../src/api/modelRuntimeProfiles';
import { modelDeployment, type ModelDeployment } from '../../../../src/api/modelDeployment';
import { LAGUNA_HAG_SOURCE_ID } from '../../../../src/api/hag';
import type { Model, ProviderConfig } from '../../types';

export interface CatalogEntry { source: ProviderConfig; model: Model }
export const entryKey = (entry: CatalogEntry) => `${entry.source.id}:${entry.model.id}`;

// Quantizations are configurations of a checkpoint, not additional model roots. Keep the rest
// of the id intact: two unrelated models with the same display name must never be merged.
const quantSuffix = /[-_. ](?:UD[-_])?(?:IQ[1-6](?:_[A-Z0-9]+)*|Q[1-8](?:_[A-Z0-9]+)*|MXFP[48]|BF16|FP16|F16|F32|FP32|FP8(?:_[A-Z0-9]+)*)$/i;
// Exact serving aliases only. Never remove arbitrary host, fine-tune, size or organization
// suffixes. A group is presentation-only; all actions keep the real source and model ID.
const aliases = new Map([
  ['laguna-s-21-118b', 'laguna-s-2.1'],
  ['laguna-s-2.1-hag-test', 'laguna-s-2.1'],
  ['neutrino-2-mimic', 'neutrino-2'],
  ['lmstudio.nvidia-nemotron-3-super-120b-a12b', 'nvidia-nemotron-3-super-120b-a12b'],
  ['demiurge-matrix-dose', 'demiurge'],
  ['demiurge-raw-matrix-2k', 'demiurge'],
]);
const titles = new Map([
  ['laguna-s-2.1', 'Laguna S 2.1'], ['laguna-xs-2.1', 'Laguna XS 2.1'],
  ['neutrino-2', 'Neutrino-2'], ['qwen4-35b-a3b', 'Qwen4 35B A3B'],
  ['qwen3-coder-next-80b', 'Qwen3 Coder Next 80B'], ['qwen3-coder-30b', 'Qwen3 Coder 30B'],
  ['nvidia-nemotron-3-super-120b-a12b', 'NVIDIA Nemotron 3 Super 120B A12B'],
  ['openmythos-27b', 'OpenMythos 27B'], ['demiurge', 'Demiurge'],
]);

function checkpoint(id: string) {
  id = id.trim();
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(id)) id = id.split(/[\\/]/).pop() ?? id;
  return id.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/i, '');
}

export function modelIdentity(entry: CatalogEntry): string {
  const served = checkpoint(entry.model.id).toLowerCase();
  const base = served.replace(quantSuffix, '');
  const id = served === 'openmythos-q4' ? 'openmythos-27b' : aliases.get(base) ?? base;
  return /^(?:default|model|auto|local|assistant|coder|chat)$/.test(id) ? `${entry.source.id}:${id}` : id;
}

export function modelTitle(entry: CatalogEntry): string {
  if (entry.model.nameCurated && entry.model.name) {
    return entry.model.id === 'neutrino-2-mimic' ? entry.model.name.replace(/ \(mimic\)$/i, '') : entry.model.name;
  }
  return titles.get(modelIdentity(entry)) ?? checkpoint(entry.model.name || entry.model.id).replace(quantSuffix, '');
}

/** Keep the short route label visible even in the narrow library column. */
export function profileRoute({ source, model }: CatalogEntry): string {
  if (source.id === LAGUNA_HAG_SOURCE_ID) return 'Mimic · HAG';
  if (model.id === 'demiurge-matrix-dose') return 'Matrix dose';
  if (model.id === 'demiurge-raw-matrix-2k') return 'Raw Matrix · 2K';
  const host = source.name.match(/\b(mimic|kobold)\b/i)?.[1].toLowerCase();
  if (host && source.kind === 'llama-cpp') {
    return `${host === 'mimic' ? 'Mimic' : 'Kobold'} · Vulkan`;
  }
  if (source.kind === 'beholdd' && /\bVulkan\b/i.test(source.name) &&
      /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(source.baseUrl)) return 'Local · Vulkan';
  if (source.kind === 'llama-cpp' && /\(local\)/i.test(source.name)) return 'Local · llama.cpp';
  return source.name;
}

export function profileVariant(entry: CatalogEntry): string {
  if (entry.source.id === LAGUNA_HAG_SOURCE_ID) return 'Human test · 512 tokens';
  const id = checkpoint(entry.model.id);
  const quant = entry.model.quantization || id.match(quantSuffix)?.[0].slice(1).toUpperCase();
  const role = entry.source.name.match(/\b(primary|fallback|alternate)\b/i)?.[1];
  return [role && role[0].toUpperCase() + role.slice(1), quant].filter(Boolean).join(' · ');
}
export interface CatalogGroup { id: string; name: string; entries: CatalogEntry[] }
export function groupModels(entries: readonly CatalogEntry[]): CatalogGroup[] {
  const groups = new Map<string, CatalogGroup>();
  for (const entry of entries) {
    const id = modelIdentity(entry);
    const found = groups.get(id);
    if (found) {
      if (entry.model.nameCurated && !found.entries.some((item) => item.model.nameCurated)) found.name = modelTitle(entry);
      found.entries.push(entry);
    } else groups.set(id, { id, name: modelTitle(entry), entries: [entry] });
  }
  return [...groups.values()];
}

export interface CatalogSnapshot {
  workloads: ModelWorkloadsView;
  runtime: ModelRuntimeProfileState | null;
  runtimeError?: string;
}
export type CatalogRecord = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ready'; value: CatalogSnapshot };
export interface CatalogProfile {
  id: string;
  entry: CatalogEntry;
  name: string;
  description: string;
  settings: WorkloadSettings;
  workload?: ModelWorkload;
  runtime?: ModelRuntimeProfile;
  runtimeId?: string;
  isDefault: boolean;
  legacyRuntime: boolean;
}
export const deploymentLabel = (value: ModelDeployment) => value === 'provider' ? 'Hosted' : value === 'distributed' ? 'Distributed' : 'Local';
export const profileTitle = (profile: CatalogProfile) =>
  profile.name === 'Default' ? profileRoute(profile.entry) : profile.name;
export const catalogProfileDeployment = (profile: CatalogProfile): ModelDeployment =>
  profile.settings.nodes?.length ? 'distributed' : modelDeployment(profile.entry.source, profile.entry.model);

/** A checkpoint can have local and distributed profiles at the same time. */
export function catalogEntryDeployments(entry: CatalogEntry, record?: CatalogRecord): ModelDeployment[] {
  return [...new Set([modelDeployment(entry.source, entry.model), ...(record?.state === 'ready'
    ? modelProfiles(entry, record.value).map(catalogProfileDeployment) : [])])];
}

/** Project legacy records without changing them. Saving/activating performs any explicit linking. */
export function modelProfiles(entry: CatalogEntry, snapshot: CatalogSnapshot): CatalogProfile[] {
  const linked = new Set<string>();
  const profiles: CatalogProfile[] = snapshot.workloads.workloads.map((workload) => {
    const runtimeId = workload.settings.runtimeProfileId;
    if (runtimeId) linked.add(runtimeId);
    return { id: `workload:${workload.id}`, entry, name: workload.name, description: workload.description,
      settings: workload.settings, workload, runtimeId,
      runtime: snapshot.runtime?.profiles.find((runtime) => runtime.id === runtimeId),
      isDefault: workload.id === snapshot.workloads.defaultId, legacyRuntime: false };
  });
  const defaults = snapshot.workloads.workloads.find((workload) => workload.id === snapshot.workloads.defaultId)?.settings ?? {};
  for (const runtime of snapshot.runtime?.profiles ?? []) {
    if (linked.has(runtime.id)) continue;
    profiles.push({ id: `runtime:${runtime.id}`, entry, name: runtime.name,
      description: runtime.baseline ? 'The original engine configuration.' : '',
      settings: { ...defaults, runtimeProfileId: runtime.id }, runtime, runtimeId: runtime.id,
      isDefault: !profiles.length && runtime.baseline, legacyRuntime: true });
  }
  if (!profiles.length) profiles.push({ id: 'default', entry, name: 'Default', description: '', settings: {}, isDefault: true, legacyRuntime: false });
  return profiles;
}

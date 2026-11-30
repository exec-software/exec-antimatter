import type { ModelWorkload, ModelWorkloadsView, WorkloadSettings } from '../../../../src/api/modelWorkloads';
import type { ModelRuntimeProfile, ModelRuntimeProfileState } from '../../../../src/api/modelRuntimeProfiles';
import { modelDeployment, type ModelDeployment } from '../../../../src/api/modelDeployment';
import type { Model, ProviderConfig } from '../../types';

export interface CatalogEntry { source: ProviderConfig; model: Model }
export const entryKey = (entry: CatalogEntry) => `${entry.source.id}:${entry.model.id}`;

// Quantizations are configurations of a checkpoint, not additional model roots. Keep the rest
// of the id intact: two unrelated models with the same display name must never be merged.
const quantSuffix = /[-_. ](?:UD[-_])?(?:IQ[1-6](?:_[A-Z0-9]+)*|Q[1-8](?:_[A-Z0-9]+)*|MXFP[48]|BF16|FP16|F16|F32|FP32|FP8(?:_[A-Z0-9]+)*)$/i;
export function modelIdentity(entry: CatalogEntry): string {
  let id = entry.model.id.trim();
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(id)) id = id.split(/[\\/]/).pop() ?? id;
  id = id.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/i, '').replace(quantSuffix, '').toLowerCase();
  return /^(?:default|model|auto|local|assistant|coder|chat)$/.test(id) ? `${entry.source.id}:${id}` : id;
}
export interface CatalogGroup { id: string; name: string; entries: CatalogEntry[] }
export function groupModels(entries: readonly CatalogEntry[]): CatalogGroup[] {
  const groups = new Map<string, CatalogGroup>();
  for (const entry of entries) {
    const id = modelIdentity(entry);
    const found = groups.get(id);
    if (found) found.entries.push(entry);
    else groups.set(id, { id, name: (entry.model.name || entry.model.id).replace(/\.gguf$/i, '').replace(quantSuffix, ''), entries: [entry] });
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

import { assertRuntimeProfileId, assertWorkloadId, type ModelWorkloadsView } from '../api/modelWorkloads';
import type { ModelRuntimeProfileState, RuntimeProfileSettings } from '../api/modelRuntimeProfiles';
import type { ProviderConfig } from '../api/types';
import type { ModelChoice } from './modelChoice';

export interface ModelProfileActivationDependencies {
  source(id: string): ProviderConfig | undefined;
  workloads(providerId: string, modelId: string): ModelWorkloadsView;
  runtime: {
    state(sourceId: string, modelId: string): Promise<ModelRuntimeProfileState>;
    apply(sourceId: string, modelId: string, profileId: string): Promise<ModelRuntimeProfileState>;
  };
  current(): ModelChoice | null;
  save(choice: ModelChoice): ModelChoice;
  selected(choice: ModelChoice): void;
}

const snapshot = (value: unknown): string => JSON.stringify(value);
const sameAllocation = (a: RuntimeProfileSettings, b: RuntimeProfileSettings): boolean =>
  a.contextTokens === b.contextTokens && a.parallel === b.parallel && (a.modelPath ?? null) === (b.modelPath ?? null);

/**
 * Explicit profile activation is the only selection path that may reconfigure an engine.
 * The regular model picker and catalog reads remain metadata-only. Runtime stores own engine
 * busy checks, verified application, and rollback; a rejected apply never changes the choice.
 */
export function createModelProfileActivator(deps: ModelProfileActivationDependencies) {
  let pending = false;
  return async (providerId: string, modelId: string, workloadId?: unknown): Promise<ModelChoice> => {
    if (pending) throw new Error('Wait for the current profile activation to finish.');
    pending = true;
    try {
      const source = deps.source(providerId);
      if (!source || !modelId || !source.models.some((model) => model.id === modelId)) {
        throw new Error('Choose a model that is still configured on this source.');
      }
      const view = deps.workloads(providerId, modelId);
      const id = workloadId === undefined ? view.defaultId || undefined : assertWorkloadId(workloadId);
      const workload = id ? view.workloads.find((entry) => entry.id === id) : undefined;
      if (id && !workload) throw new Error('This profile no longer exists. Refresh the model and select another profile.');
      const initialSource = sourceIdentity(source, modelId);
      const initialWorkload = snapshot(workload ?? null);
      const initialChoice = snapshot(deps.current());

      const stillCurrent = () => {
        const latestSource = deps.source(providerId);
        const latestView = deps.workloads(providerId, modelId);
        const latest = id ? latestView.workloads.find((entry) => entry.id === id) : undefined;
        if (!latestSource || sourceIdentity(latestSource, modelId) !== initialSource
          || snapshot(latest ?? null) !== initialWorkload
          || (workloadId === undefined && (latestView.defaultId || undefined) !== id)) {
          throw new Error('The model or profile changed during activation. Review its settings and activate it again.');
        }
        if (snapshot(deps.current()) !== initialChoice) {
          throw new Error('The selected model changed during activation. Your newer selection has been kept.');
        }
      };

      const runtimeId = workload?.settings.runtimeProfileId;
      if (runtimeId) {
        assertRuntimeProfileId(runtimeId);
        const state = await deps.runtime.state(providerId, modelId);
        stillCurrent();
        const target = matchingRuntime(state, providerId, modelId, runtimeId);
        const alreadyActive = state.activeProfileId === runtimeId && !state.recoveryOnly && !state.applying
          && !!state.actual && sameAllocation(state.actual, target);
        if (!alreadyActive) {
          if (state.busy || state.applying) throw new Error('This engine is busy. Wait for its active work to finish before activating this profile.');
          const applied = await deps.runtime.apply(providerId, modelId, runtimeId);
          stillCurrent();
          const appliedTarget = matchingRuntime(applied, providerId, modelId, runtimeId);
          if (applied.activeProfileId !== runtimeId || !applied.actual || !sameAllocation(applied.actual, appliedTarget)
            || !sameAllocation(appliedTarget, target)) {
            throw new Error('The engine did not verify this profile. The model selection has not changed.');
          }
        }
      }
      stillCurrent();
      const saved = deps.save({ providerId, modelId, ...(id ? { workloadId: id } : {}) });
      deps.selected(saved);
      return saved;
    } finally { pending = false; }
  };
}

function sourceIdentity(source: ProviderConfig, modelId: string): string {
  // A probe can refresh labels or capacity while an engine is reloaded. Those observations do
  // not change the selected identity; removing the entry or changing its connection does.
  // The credential participates in the comparison but is never returned.
  return snapshot({ id: source.id, kind: source.kind, protocol: source.protocol, baseUrl: source.baseUrl,
    apiKey: source.apiKey, model: source.models.some((entry) => entry.id === modelId) ? modelId : null });
}

function matchingRuntime(state: ModelRuntimeProfileState, sourceId: string, modelId: string, runtimeId: string) {
  if (state.sourceId !== sourceId || state.modelId !== modelId) throw new Error('The engine replied for a different model. Refresh and try again.');
  const target = state.profiles.find((profile) => profile.id === runtimeId);
  if (!target) throw new Error('The engine profile linked to this profile no longer exists. Choose another runtime configuration.');
  if (!state.supported && !(state.recoveryOnly && target.baseline)) {
    throw new Error(state.reason || 'This model cannot apply its linked engine profile.');
  }
  return target;
}

import type { InferenceSource } from './sourceStore';
import { discoverableConversationModels, mergeProbedModels, type ProbeResult } from './probe';
import type { WireProtocol } from '../api/types';

export interface SourceRefreshDeps {
  probe(baseUrl: string, apiKey?: string, protocol?: WireProtocol): Promise<ProbeResult>;
  save(source: InferenceSource): InferenceSource;
}

export interface SourceRefreshResult {
  probe: ProbeResult;
  saved: InferenceSource | null;
}

/**
 * OpenCode Zen's shared catalog is heterogeneous: one `/models` response can contain models that
 * require Responses, Messages, or another native protocol. A source has exactly one protocol, so
 * adopting that generic list would advertise models through the wrong wire format. Zen models
 * are declared explicitly in the Model Library until discovery is protocol-scoped upstream.
 */
export function mayAdoptProbedCatalog(source: Pick<InferenceSource, 'kind'>): boolean {
  return source.kind !== 'opencode-zen';
}

/**
 * Tests a configured source with its main-process credential and optionally persists what it
 * learned. Observations are merged into the existing catalog so an incomplete/transient model
 * list cannot erase curated or registered entries.
 */
export async function refreshSource(
  source: InferenceSource,
  persist: boolean,
  deps: SourceRefreshDeps
): Promise<SourceRefreshResult> {
  const probe = await deps.probe(source.baseUrl, source.apiKey || undefined, source.protocol);
  if (!persist || !probe.ok || !mayAdoptProbedCatalog(source)) return { probe, saved: null };

  // Probe results are external runtime input and tests/custom transports can bypass probeSource's
  // own normalization, so enforce the protocol's discovery eligibility again at persistence.
  // Existing explicit declarations remain in `source.models` and are therefore never filtered.
  const observed = discoverableConversationModels(source.protocol ?? 'openai-chat', probe.models);
  const models = mergeProbedModels(source.models, observed);
  const saved = deps.save({ ...source, models });
  return { probe, saved };
}

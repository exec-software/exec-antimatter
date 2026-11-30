import { sourceDeployment, type ModelDeployment } from '../../../../src/api/modelDeployment';
import type { UniverseGeneratorView } from '../../../../src/api/universes';
import type { ProviderConfig } from '../../types';

/** Media configuration stays in the universe binding store, separate from chat providers. */
export interface MediaCatalogEntry {
  id: string;
  view: UniverseGeneratorView;
  source?: ProviderConfig;
  deployment: ModelDeployment;
}

export function mediaCatalogEntries(generators: readonly UniverseGeneratorView[], providers: readonly ProviderConfig[],
  category: ModelDeployment | 'all' = 'all', query = ''): MediaCatalogEntry[] {
  const needle = query.trim().toLowerCase();
  return generators.filter(({ spec }) => spec.adapter === 'beholdd-video').map((view) => {
    const source = providers.find((entry) => entry.id === view.binding.sourceId && entry.kind === 'beholdd');
    return { id: `video:${view.spec.id}`, view, source, deployment: source ? sourceDeployment(source) : 'local' as const };
  }).filter((entry) => (category === 'all' || entry.deployment === category)
    && (!needle || `${entry.view.spec.name} ${entry.view.spec.weights?.repoId ?? ''} video ${entry.source?.name ?? ''}`.toLowerCase().includes(needle)));
}

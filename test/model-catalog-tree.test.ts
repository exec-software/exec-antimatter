import assert from 'node:assert/strict';
import test from 'node:test';
import { groupModels, modelProfiles, modelIdentity, catalogProfileDeployment, catalogEntryDeployments, type CatalogEntry, type CatalogSnapshot } from '../renderer/src/components/hub/modelCatalog';
import { filterLibraryEntries } from '../renderer/src/components/hub/libraryFilters';
import { mediaCatalogEntries } from '../renderer/src/components/hub/mediaModelCatalog';
import { GENERATOR_SPECS } from '../src/api/universeCatalog';
import { emptyBinding } from '../src/api/generators';
import type { ProviderConfig } from '../renderer/src/types';
const entry = (id: string, source = 'local', name = id): CatalogEntry => ({ source: { id: source, name: source, kind: source === 'hosted' ? 'openai' : 'beholdd', baseUrl: source === 'hosted' ? 'https://example.test/v1' : 'http://localhost/v1', models: [], supportsStreaming: true } as ProviderConfig, model: { id, name } });
const snapshot = (): CatalogSnapshot => ({ workloads: { providerId: 'local', modelId: 'coder', defaultId: 'work', workloads: [{ id: 'work', name: 'Coding', description: 'Edits', settings: { runtimeProfileId: 'engine', instructions: 'Carefully' } }] }, runtime: { sourceId: 'local', modelId: 'coder', supported: true, captured: true, busy: false, applying: false, activeProfileId: 'engine', actual: { contextTokens: 4096, parallel: 1 }, quantizations: [], profiles: [
  { id: 'engine', name: 'Old engine name', contextTokens: 4096, parallel: 1, baseline: false, createdAt: 1, updatedAt: 1 },
  { id: 'original', name: 'Straight shot', contextTokens: 16384, parallel: 1, baseline: true, createdAt: 1, updatedAt: 1 },
] } });

test('one checkpoint across connections and quantizations has one model root', () => {
  const groups = groupModels([entry('Example-32B-Q4_K_M.gguf'), entry('Example-32B-Q8_0', 'hosted'), entry('example-32b', 'second')]);
  assert.equal(groups.length, 1); assert.equal(groups[0].entries.length, 3);
  assert.equal(groups[0].name, 'Example-32B');
});
test('display-name collisions and anonymous source aliases do not merge unrelated models', () => {
  assert.equal(groupModels([entry('alpha-32b','a','Coder'), entry('beta-70b','b','Coder')]).length, 2);
  assert.equal(groupModels([entry('default','a'), entry('default','b')]).length, 2);
  assert.notEqual(modelIdentity(entry('org-a/model')), modelIdentity(entry('org-b/model')));
});
test('linked engine configuration appears inside its profile rather than as a duplicate child', () => {
  const view = snapshot(); const profiles = modelProfiles(entry('coder'), view);
  assert.deepEqual(profiles.map((profile) => profile.name), ['Coding', 'Straight shot']);
  assert.equal(profiles[0].runtime?.id, 'engine'); assert.equal(profiles[0].isDefault, true);
  assert.equal(profiles[1].legacyRuntime, true); assert.equal(profiles[1].settings.instructions, 'Carefully');
  assert.equal(view.workloads.workloads.length, 1, 'projecting the tree never migrates or writes state');
});
test('missing runtime links stay visible and unlinked defaults remain usable', () => {
  const view = snapshot(); view.runtime = null;
  const profile = modelProfiles(entry('coder'), view)[0];
  assert.equal(profile.runtimeId, 'engine'); assert.equal(profile.runtime, undefined);
  view.workloads.workloads = []; view.workloads.defaultId = '';
  const defaults = modelProfiles(entry('coder'), view);
  assert.equal(defaults[0].id, 'default'); assert.equal(defaults[0].workload, undefined);
});
test('deployment pills follow profile distribution or source while preserving profile ownership', () => {
  const view = snapshot(); const local = modelProfiles(entry('coder'), view)[0];
  assert.equal(catalogProfileDeployment(local), 'local');
  assert.equal(catalogProfileDeployment({ ...local, settings: { nodes: ['peer:5000'] } }), 'distributed');
  assert.equal(catalogProfileDeployment({ ...local, entry: entry('coder', 'hosted') }), 'provider');
});

test('a distributed child keeps its local model root in the Distributed filter', () => {
  const model = entry('coder'); model.source.models = [model.model];
  const view = snapshot(); view.workloads.workloads.push({ id: 'team', name: 'Team', description: '', settings: { nodes: ['worker:5000'] } });
  const records = { 'local:coder': { state: 'ready' as const, value: view } };
  assert.deepEqual(catalogEntryDeployments(model, records['local:coder']), ['local', 'distributed']);
  assert.deepEqual(filterLibraryEntries([model.source], 'distributed', '', false, records).map((entry) => entry.model.id), ['coder']);
  assert.equal(filterLibraryEntries([model.source], 'provider', '', false, records).length, 0);
  assert.equal(filterLibraryEntries([model.source], 'distributed', 'other', false, records).length, 0);
  model.model.hidden = true;
  assert.equal(filterLibraryEntries([model.source], 'distributed', '', false, records).length, 0);
});

test('Wan is a separate media catalog entry backed by its existing binding', () => {
  const source = entry('coder').source;
  const generators = GENERATOR_SPECS.map((spec) => ({ spec, binding: { ...emptyBinding(spec.id), sourceId: source.id, steps: 31, guidance: 4 }, problem: null }));
  const media = mediaCatalogEntries(generators, [source]);
  assert.equal(media.length, 1);
  assert.equal(media[0].view.spec.id, 'wan-2-2-beholdd');
  assert.equal(media[0].view.binding, generators.find((entry) => entry.spec.id === 'wan-2-2-beholdd')!.binding);
  assert.equal(media[0].source, source);
  assert.deepEqual(source.models, [], 'media projection never inserts video into a conversation source');
  assert.equal(mediaCatalogEntries(generators, [source], 'all', 'video').length, 1);
  assert.equal(mediaCatalogEntries(generators, [source], 'all', 'wan').length, 1);
  assert.equal(mediaCatalogEntries(generators, [source], 'distributed').length, 0);
  assert.equal(mediaCatalogEntries(generators, [source], 'provider').length, 0);
  assert.equal(mediaCatalogEntries(generators, []).length, 1, 'an unconfigured generator remains available to configure');
});

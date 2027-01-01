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

test('known served aliases and quantized files share a checkpoint without rewriting their routes', () => {
  const families = [
    ['laguna-s-2.1', 'laguna-s-21-118b-iq4', 'laguna-s-2.1-hag-test'],
    ['Neutrino-2', 'neutrino-2-mimic'],
    ['NVIDIA-Nemotron-3-Super-120B-A12B-Q8_0', 'lmstudio.NVIDIA-Nemotron-3-Super-120B-A12B-Q4_K_M',
      'NVIDIA-Nemotron-3-Super-120B-A12B-UD-IQ4_XS-00001-of-00003.gguf'],
    ['Qwen4-35B-A3B', 'qwen4-35b-a3b-q4', 'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf'],
  ];
  const routes = families.flatMap((family) => family.map((id, index) => entry(id, `source-${index}`)));
  const before = structuredClone(routes);
  const groups = groupModels(routes);
  assert.equal(groups.length, families.length);
  assert.equal(modelIdentity(routes[0]), 'laguna-s-2.1');
  for (const family of families) {
    const id = modelIdentity(entry(family[0]));
    const group = groups.find((candidate) => candidate.id === id);
    assert.ok(group, family[0]);
    assert.deepEqual(group.entries.map(({ model }) => model.id).sort(), [...family].sort());
    for (const route of group.entries) {
      assert.equal(modelIdentity(route), id);
      assert.ok(routes.includes(route), 'profiles must still address the original source/model pair');
    }
  }
  assert.deepEqual(routes, before);
});

test('checkpoint names find every Laguna route even when no display label contains the query', () => {
  const routes = [
    entry('laguna-s-2.1', 'local', ''), entry('laguna-s-21-118b-iq4', 'mimic', ''),
    entry('laguna-s-2.1-hag-test', 'mimic-laguna-hag-human', ''), entry('laguna-xs-2.1', 'small', ''),
  ];
  const providers = routes.map(({ source, model }) => ({ ...source, models: [model] }));
  const before = structuredClone(providers);
  const found = filterLibraryEntries(providers, 'all', 'Laguna S 2.1');
  assert.deepEqual(found.map(({ source, model }) => [source.id, model.id]), [
    ['local', 'laguna-s-2.1'], ['mimic', 'laguna-s-21-118b-iq4'],
    ['mimic-laguna-hag-human', 'laguna-s-2.1-hag-test'],
  ]);
  assert.equal(groupModels(found).length, 1);
  assert.deepEqual(providers, before);
  providers[1].models[0].quantization = 'UD-IQ4_XS';
  assert.deepEqual(filterLibraryEntries(providers, 'all', 'Laguna XS').map(({ model }) => model.id), ['laguna-xs-2.1']);
  assert.deepEqual(filterLibraryEntries(providers, 'all', 'Mimic HAG').map(({ model }) => model.id), ['laguna-s-2.1-hag-test']);
  assert.deepEqual(filterLibraryEntries(providers, 'all', 'UD-IQ4_XS').map(({ model }) => model.id), ['laguna-s-21-118b-iq4']);
});

test('a familiar display label or a route-like suffix is not enough to merge another checkpoint', () => {
  for (const [left, right] of [
    ['laguna-s-2.1', 'laguna-xs-2.1'], ['laguna-s-2.1', 'laguna-s-2.1-custom'],
    ['neutrino-2', 'neutrino-2-mimic-finetune'], ['example', 'example-mimic'],
    ['example', 'example-hag-test'], ['qwen4-35b-a3b-q4', 'qwen4-35b-a3b-coder-q4'],
  ]) {
    assert.equal(groupModels([entry(left, 'a', 'Laguna S 2.1'), entry(right, 'b', 'Laguna S 2.1')]).length, 2,
      `${left} must not absorb ${right}`);
  }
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

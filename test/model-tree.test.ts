import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelTree, type TreeEntry } from '../renderer/src/components/hub/ModelTree';
import { entryKey, type CatalogRecord } from '../renderer/src/components/hub/modelCatalog';
import type { Model, ProviderConfig } from '../renderer/src/types';

const source = (id: string, name: string): ProviderConfig =>
  ({ id, name, baseUrl: `http://${id}.invalid/v1`, kind: 'llama-cpp', models: [], supportsStreaming: true }) as ProviderConfig;

const model = (id: string, name: string): Model => ({ id, name }) as Model;

const entries: TreeEntry[] = [
  { source: source('local', 'beholdd GPU (Vulkan)'), model: model('laguna-s-2.1', 'Laguna S 2.1') },
  { source: source('mimic', 'Laguna S 2.1 (mimic, hosted)'), model: model('laguna-s-21-118b-iq4', 'Laguna S 2.1 118B') },
  { source: { ...source('mimic-laguna-hag-human', 'Laguna S 2.1 · Mimic (HAG test)'), kind: 'openai-compatible' },
    model: model('laguna-s-2.1-hag-test', 'Laguna S 2.1 · HAG test') },
];
const other = { source: source('other', 'Other engine'), model: model('laguna-xs-2.1', 'Laguna XS 2.1') };
const records: Record<string, CatalogRecord> = Object.fromEntries(entries.map((entry) => [
  entryKey(entry), { state: 'ready', value: { runtime: null, workloads: {
    providerId: entry.source.id, modelId: entry.model.id, defaultId: '', workloads: [],
  } } },
]));

const render = (props: Partial<Parameters<typeof ModelTree>[0]> = {}) =>
  renderToStaticMarkup(createElement(ModelTree, {
    entries,
    selection: null,
    onSelect: () => {},
    current: { providerId: 'local', modelId: 'laguna-s-2.1' },
    resident: new Set<string>(),
    ...props,
  }));

test('a collapsed tree has one checkpoint root for all three Laguna routes', () => {
  const markup = render();
  assert.match(markup, /aria-label="Expand Laguna S 2\.1"/);
  assert.match(markup, /data-model-root="laguna-s-2\.1"/);
  // A tree, announced as one, so it is navigable rather than merely indented.
  assert.match(markup, /role="tree"/);
  assert.match(markup, /aria-label="Model Library"/);
  assert.equal(markup.match(/role="treeitem"/g)?.length, 1);
  assert.doesNotMatch(markup, /role="group"/);
});

test('collapsed roots ask the main process for nothing', () => {
  // Workloads load on expand. A library holds more models than anyone opens, and a collapsed row
  // that still costs an IPC round trip is the kind of thing that only shows up on a big catalog.
  // No electronAPI is stubbed here at all: if the tree read one while collapsed, this would throw.
  const markup = render();
  assert.doesNotMatch(markup, /Reading profiles/);
  assert.doesNotMatch(markup, /aria-expanded="true"/);
});

test('chat and residency marks roll up from different routes to a single checkpoint', () => {
  const markup = render({ entries: [...entries, other], resident: new Set([entryKey(entries[2])]) });
  assert.match(markup, /in this chat/);
  assert.match(markup, /loaded/);
  // The other checkpoint is neither loaded nor current.
  assert.equal(markup.match(/in this chat/g)?.length, 1);
  assert.equal(markup.match(/>loaded</g)?.length, 1);
});

test('selecting a model marks that row selected without expanding the whole library', () => {
  const markup = render({ entries: [...entries, other], records,
    selection: { sourceId: 'mimic', modelId: 'laguna-s-21-118b-iq4' } });
  assert.equal(markup.match(/aria-expanded="true"/g)?.length, 1);
  assert.equal(markup.match(/aria-expanded="false"/g)?.length, 1);
  assert.match(markup, /aria-label="Collapse Laguna S 2\.1"/);
  assert.doesNotMatch(markup, /Reading profiles/);
  assert.equal(markup.match(/aria-selected="true"/g)?.length, 1);
});

test('the selected Mimic HAG profile is a distinct child, not a renamed model or source', () => {
  const before = structuredClone(entries);
  const markup = render({ records, onRename: () => assert.fail('rendering must not rename a route'),
    selection: { sourceId: 'mimic-laguna-hag-human', modelId: 'laguna-s-2.1-hag-test', profileId: 'default' } });
  assert.equal(markup.match(/data-model-root=/g)?.length, 1);
  assert.equal(markup.match(/aria-selected="true"/g)?.length, 1);
  const children = markup.split('role="group"')[1];
  assert.ok(children);
  assert.equal(children.match(/role="treeitem"/g)?.length, entries.length);
  const selected = children.split('</li>').find((row) => row.includes('aria-selected="true"'));
  assert.ok(selected);
  assert.match(selected.replace(/<[^>]+>/g, ''), /Mimic · HAG/);
  assert.deepEqual(entries, before);
});

test('an empty library says what to do instead of rendering an empty tree', () => {
  const markup = render({ entries: [] });
  assert.doesNotMatch(markup, /role="tree"/);
  assert.match(markup, /Manage connections/);
});

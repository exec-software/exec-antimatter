import assert from 'node:assert/strict';
import test from 'node:test';
import type { InferenceSource } from '../src/main/sourceStore';
import { declareModel, removeDeclaredModel, updateModelMetadata } from '../src/main/modelCatalog';

const configured = (): InferenceSource => ({
  id: 'private-source',
  name: 'Private source',
  apiKey: 'stored-secret',
  baseUrl: 'https://models.example/v1',
  models: [{ id: 'server-model', name: 'Server model', contextWindow: 32_768 }],
  supportsStreaming: true,
  kind: 'openai',
  createdAt: 1,
});

test('declaring a model adds normalized durable metadata without touching the source credential', () => {
  const source = configured();
  const next = declareModel(source, {
    id: '  org/nemotron-super  ',
    name: '  Nemotron Super  ',
    architecture: '  nemotron_h_moe ',
    quantization: ' Q4_K_M ',
    contextWindow: 131_072,
    vision: false,
  });

  assert.equal(next.apiKey, 'stored-secret');
  assert.equal(source.models.length, 1, 'catalog operations do not mutate the caller');
  assert.deepEqual(next.models[1], {
    id: 'org/nemotron-super',
    name: 'Nemotron Super',
    architecture: 'nemotron_h_moe',
    quantization: 'Q4_K_M',
    contextWindow: 131_072,
    vision: false,
    manuallyDeclared: true,
    contextWindowCurated: true,
    visionCurated: true,
  });
  assert.throws(() => declareModel(next, { id: 'org/nemotron-super' }), /already declared/);
});

test('metadata editing keeps model identity and declaration origin while allowing optional values to clear', () => {
  const declared = declareModel(configured(), { id: 'manual', architecture: 'qwen3' });
  const next = updateModelMetadata(declared, 'manual', {
    name: 'Manual model',
    architecture: null,
    quantization: 'Q8_0',
    contextWindow: 65_536,
    vision: true,
  });

  assert.deepEqual(next.models[1], {
    id: 'manual',
    name: 'Manual model',
    quantization: 'Q8_0',
    contextWindow: 65_536,
    vision: true,
    manuallyDeclared: true,
    contextWindowCurated: true,
    visionCurated: true,
  });
  assert.equal(next.apiKey, 'stored-secret');
  assert.throws(
    () => updateModelMetadata(next, 'manual', { name: '   ' }),
    /Display name is required/
  );
});

test('a partial metadata patch preserves existing values and their curated provenance', () => {
  const declared = declareModel(configured(), {
    id: 'manual',
    architecture: 'qwen3',
    contextWindow: 65_536,
    vision: false,
  });
  const renamed = updateModelMetadata(declared, 'manual', { name: 'Renamed only' });

  assert.deepEqual(renamed.models[1], {
    id: 'manual',
    name: 'Renamed only',
    architecture: 'qwen3',
    contextWindow: 65_536,
    vision: false,
    manuallyDeclared: true,
    contextWindowCurated: true,
    visionCurated: true,
  });

  const unknown = updateModelMetadata(renamed, 'manual', {
    name: 'Explicitly unknown',
    contextWindow: null,
    vision: null,
  });
  assert.deepEqual(unknown.models[1], {
    id: 'manual',
    name: 'Explicitly unknown',
    architecture: 'qwen3',
    manuallyDeclared: true,
    contextWindowCurated: true,
    visionCurated: true,
  });
});

test('removal is limited to explicitly declared entries', () => {
  const source = declareModel(configured(), { id: 'manual' });
  assert.throws(() => removeDeclaredModel(source, 'server-model'), /managed by its source/);
  const next = removeDeclaredModel(source, 'manual');
  assert.deepEqual(next.models.map((model) => model.id), ['server-model']);
  assert.equal(next.apiKey, 'stored-secret');
});

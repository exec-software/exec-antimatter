import assert from 'node:assert/strict';
import test from 'node:test';
import type { InferenceSource } from '../src/main/sourceStore';
import { refreshSource } from '../src/main/sourceRefresh';

const configured = (): InferenceSource => ({
  id: 'private-source',
  name: 'Private source',
  apiKey: 'stored-secret',
  baseUrl: 'https://models.example/v1',
  models: [
    {
      id: 'known',
      name: 'Friendly known',
      architecture: 'nemotron_h_moe',
      quantization: 'Q4_K_M',
      contextWindow: 131_072,
      vision: true,
      manuallyDeclared: true,
      contextWindowCurated: true,
      visionCurated: true,
    },
    { id: 'curated', name: 'Curated' },
    { id: 'kept-unknown', name: 'Kept unknown', contextWindowCurated: true, visionCurated: true },
    { id: 'observed', name: 'Observed', contextWindow: 32_768, vision: true },
  ],
  supportsStreaming: true,
  kind: 'openai',
  createdAt: 1,
});

test('testing a configured source uses its stored credential without writing it back', async () => {
  let saved = false;
  let request: { baseUrl: string; apiKey?: string; protocol?: string } | null = null;
  const result = await refreshSource(configured(), false, {
    probe: async (baseUrl, apiKey, protocol) => {
      request = { baseUrl, apiKey, protocol };
      return { ok: true, latencyMs: 2, models: [{ id: 'known', name: 'known', contextWindow: 32_768 }] };
    },
    save: (source) => {
      saved = true;
      return source;
    },
  });

  assert.deepEqual(request, {
    baseUrl: 'https://models.example/v1',
    apiKey: 'stored-secret',
    protocol: undefined,
  });
  assert.equal(result.probe.ok, true);
  assert.equal(result.saved, null);
  assert.equal(saved, false);
});

test('refresh merges durable metadata and preserves configured models and the private credential', async () => {
  let written: InferenceSource | null = null;
  const result = await refreshSource(configured(), true, {
    probe: async () => ({
      ok: true,
      latencyMs: 3,
      models: [
        { id: 'known', name: 'server name', contextWindow: 65_536, vision: false },
        { id: 'kept-unknown', name: 'server unknown', contextWindow: 65_536, vision: false },
        { id: 'observed', name: 'server observed', contextWindow: 65_536, vision: false },
        { id: 'new', name: 'New model', vision: true },
      ],
    }),
    save: (source) => {
      written = source;
      return source;
    },
  });

  assert.equal(result.saved, written);
  assert.equal(written?.apiKey, 'stored-secret');
  // `curated` is absent from the probe and carries no declaration or Library edit, so it goes:
  // it was only ever adopted from a listing, and the source has stopped listing it. `kept-unknown`
  // is the same shape plus curated metadata, which is exactly what makes it survive.
  assert.deepEqual(written?.models, [
    {
      id: 'known',
      name: 'Friendly known',
      architecture: 'nemotron_h_moe',
      quantization: 'Q4_K_M',
      contextWindow: 131_072,
      vision: true,
      manuallyDeclared: true,
      contextWindowCurated: true,
      visionCurated: true,
    },
    { id: 'kept-unknown', name: 'Kept unknown', contextWindowCurated: true, visionCurated: true },
    { id: 'observed', name: 'Observed', contextWindow: 65_536, vision: false },
    { id: 'new', name: 'New model', vision: true },
  ]);
});

test('Responses refresh filters discovery-only products but preserves an explicit declaration', async () => {
  const source: InferenceSource = {
    ...configured(),
    protocol: 'openai-responses',
    models: [{ id: 'gpt-image-1', name: 'Explicit image endpoint', manuallyDeclared: true }],
  };
  let written: InferenceSource | null = null;
  await refreshSource(source, true, {
    // A custom transport can bypass probeSource, so persistence enforces this boundary too.
    probe: async () => ({
      ok: true,
      latencyMs: 1,
      models: [
        { id: 'gpt-image-1', name: 'Image' },
        { id: 'text-embedding-3-large', name: 'Embedding' },
        { id: 'gpt-5.2', name: 'GPT 5.2' },
      ],
    }),
    save: (next) => (written = next),
  });

  assert.deepEqual(written?.models.map((model) => model.id), ['gpt-image-1', 'gpt-5.2']);
  assert.equal(written?.models[0]?.manuallyDeclared, true, 'explicit declarations are never invalidated by discovery');
});

test('a failed refresh never rewrites the configured catalog', async () => {
  let saved = false;
  const result = await refreshSource(configured(), true, {
    probe: async () => ({ ok: false, latencyMs: 5, models: [], error: 'offline' }),
    save: (source) => {
      saved = true;
      return source;
    },
  });

  assert.equal(result.probe.error, 'offline');
  assert.equal(result.saved, null);
  assert.equal(saved, false);
});

test('OpenCode Zen refresh never imports its heterogeneous shared model catalog', async () => {
  const zen: InferenceSource = {
    ...configured(),
    id: 'opencode-zen-responses',
    name: 'OpenCode Zen — Responses',
    kind: 'opencode-zen',
    protocol: 'openai-responses',
    models: [],
  };
  let saved = false;
  let observedProtocol = '';
  const result = await refreshSource(zen, true, {
    probe: async (_baseUrl, _apiKey, protocol) => {
      observedProtocol = protocol ?? '';
      return {
        ok: true,
        latencyMs: 4,
        models: [
          { id: 'gpt-5', name: 'GPT 5' },
          { id: 'claude-sonnet', name: 'Claude Sonnet' },
        ],
      };
    },
    save: (source) => {
      saved = true;
      return source;
    },
  });

  assert.equal(observedProtocol, 'openai-responses', 'probing still checks the configured endpoint');
  assert.equal(result.probe.ok, true);
  assert.equal(result.probe.models.length, 2, 'the diagnostic probe result remains truthful');
  assert.equal(result.saved, null);
  assert.equal(saved, false, 'a generic Zen catalog must not cross a protocol boundary');
  assert.deepEqual(zen.models, []);
});

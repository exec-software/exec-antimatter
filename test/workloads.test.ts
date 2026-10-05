import assert from 'node:assert/strict';
import test from 'node:test';
import manifest from '../releases/model-manifest.json';
import { WORKLOADS, downloadWorkload, listWorkloads, renderWorkloadPreset, workloadById } from '../src/main/workloads';
import { groupVariants } from '../src/main/hub/api';
import type { DownloadRecord, HubVariant } from '../src/main/hub/types';

test('consumer workload uses the exact installer model and every catalog set is complete and pinned', () => {
  const qwen = workloadById('qwen3-coder-30b-q8');
  assert.equal(qwen.repoId, manifest.source.repository);
  assert.equal(qwen.revision, manifest.source.revision);
  assert.deepEqual(qwen.files, [{ path: manifest.source.filename, size: manifest.bytes, sha256: manifest.sha256 }]);
  for (const workload of WORKLOADS) {
    assert.match(workload.revision, /^[0-9a-f]{40}$/);
    for (const file of workload.files) { assert.match(file.sha256, /^[0-9a-f]{64}$/); assert.ok(file.size > 0); }
    const variants = groupVariants(workload.files);
    assert.equal(variants.length, 1);
    assert.equal(variants[0].key, workload.variantKey);
    assert.equal(variants[0].complete, true);
    assert.equal(variants[0].quant, workload.quantization);
    assert.ok(workload.contextTokens > workload.maxOutputTokens);
  }
});

test('catalog download only enqueues reviewed files and preserves normal queue ownership', () => {
  let queued: { repoId: string; revision: string; variant: HubVariant } | undefined;
  const downloads = { enqueue(input: { repoId: string; revision: string; variant: HubVariant }) { queued = input; return {} as DownloadRecord; }, list: () => [] };
  const catalog = downloadWorkload(downloads, 'deepseek-v4-flash-0731-q2');
  assert.equal(queued?.variant.files.length, 3);
  assert.equal(queued?.variant.bytes, 96832508352);
  assert.equal(queued?.revision, 'fbbb5b93fb787c21338159b0af3318bb3f4d9768');
  assert.equal(catalog.length, 3);
  assert.throws(() => downloadWorkload(downloads, { id: 'deepseek-v4-flash-0731-q2', files: [] }), /catalog/);
  assert.throws(() => downloadWorkload(downloads, '../custom'), /catalog/);
  catalog[0].files[0].sha256 = 'changed';
  assert.equal(listWorkloads(downloads)[0].files[0].sha256, manifest.sha256);
});

test('download state matches exact revisions, not a similarly named model', () => {
  const workload = workloadById('qwen3-coder-30b-q8');
  const record = { id: 'download', repoId: workload.repoId, revision: 'wrong', variantKey: workload.variantKey, state: 'ready', bytesDone: 42, error: null, path: '/model.gguf' } as DownloadRecord;
  assert.equal(listWorkloads({ list: () => [record] })[0].download, null);
  record.revision = workload.revision;
  assert.equal(listWorkloads({ list: () => [record] })[0].download?.path, '/model.gguf');
});

test('presets are lazy, keep context promises, and reject path or peer injection', () => {
  const preset = renderWorkloadPreset('qwen3-coder-30b-q8', '/cache/model.gguf');
  assert.match(preset, /load-on-startup = false/);
  assert.match(preset, /ctx-size = 32768/);
  assert.match(preset, /fit-ctx = 32768/);
  assert.match(preset, /^fit = on$/m);
  assert.match(preset, /^device = Vulkan0$/m);
  assert.match(preset, /parallel = 1/);
  assert.throws(() => renderWorkloadPreset('qwen3-coder-30b-q8', 'relative.gguf'), /absolute/);
  assert.throws(() => renderWorkloadPreset('qwen3-coder-30b-q8', '/cache/model.gguf\nrpc = bad:1'), /absolute/);
  assert.throws(() => renderWorkloadPreset('mimo-v26-flash-mxfp4', '/cache/model.gguf'), /peers/);
  assert.match(renderWorkloadPreset('mimo-v26-flash-mxfp4', '/cache/model.gguf', ['gpu-box:50052', '[::1]:50052']), /rpc = gpu-box:50052,\[::1\]:50052/);
  for (const peer of ['bad:0', 'bad:65536', 'bad:22\nmodel=/elsewhere', 'http://host:1234', 'user@host:22']) {
    assert.throws(() => renderWorkloadPreset('mimo-v26-flash-mxfp4', '/cache/model.gguf', [peer]), /host:port/);
  }
});

test('Qwen with RPC peers keeps adaptive placement across local and remote devices', () => {
  const preset = renderWorkloadPreset('qwen3-coder-30b-q8', '/cache/model.gguf', ['gpu-box:50052']);
  assert.match(preset, /^rpc = gpu-box:50052$/m);
  assert.match(preset, /^fit = on$/m);
  assert.match(preset, /^fit-ctx = 32768$/m);
  assert.doesNotMatch(preset, /^device\s*=/m);
  assert.doesNotMatch(preset, /^n-gpu-layers\s*=/m, 'adaptive fitting keeps the offload count unset');
  assert.equal(workloadById('qwen3-coder-30b-q8').engine, 'llama.cpp Vulkan');
});

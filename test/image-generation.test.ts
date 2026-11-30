import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ProviderConfig } from '../src/api/types';
import { defaultImageProfile, validateImageProfile, type ImageGenerationState } from '../src/api/imageGeneration';
import { ImageDocumentStore } from '../src/main/imageDocuments';
import { ImageGenerationService, boundedImageResponse } from '../src/main/imageGeneration';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCGkAAAAASUVORK5CYII=', 'base64');
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

function harness(t: test.TestContext, options: {
  onCreate?: () => void;
  onProgress?: (state: ImageGenerationState) => void;
  fetcher?: typeof fetch;
  status?: string;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-image-generation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const documents = new ImageDocumentStore(join(root, 'documents'));
  const document = documents.create({ title: 'Original' }).document;
  const source = { id: 'source', name: 'Test', kind: 'beholdd', baseUrl: 'http://localhost:6781/v1',
    apiKey: 'test-secret-do-not-display', models: [], supportsStreaming: true } as ProviderConfig;
  const calls: { url: string; method: string; authorization: string | null; body: string }[] = [];
  const states: ImageGenerationState[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('Authorization'), body: String(init?.body ?? '') });
    if (options.fetcher) { return options.fetcher(input, init); }
    if (url.endsWith('/images/models')) { return json({ data: [{ id: defaultImageProfile().model }] }); }
    if (init?.method === 'DELETE') { return json({ status: 'cancelled' }); }
    if (url.endsWith('/images')) {
      options.onCreate?.();
      return json({ id: 'remote-1', status: options.status ?? 'completed', progress: 25 });
    }
    if (url.endsWith('/content')) { return new Response(PNG, { headers: { 'content-type': 'image/png' } }); }
    return json({ id: 'remote-1', status: 'completed', output: { seed: 123 } });
  }) as typeof fetch;
  const service = new ImageGenerationService(join(root, 'generation.json'), {
    source: (id) => id === source.id ? source : undefined,
    assertDocument: (id) => { documents.read(id); },
    attach: (id, name, dataUrl) => {
      const current = documents.read(id);
      const changed = documents.importRaster(id, current.document.revision, { name, dataUrl });
      return changed.document.layers.at(-1)!.id;
    },
    notify: (state) => { states.push(state); options.onProgress?.(state); }, fetch: fetcher, pollMs: 1,
  });
  service.configure({ ...defaultImageProfile(), sourceId: source.id });
  const settled = async () => {
    const deadline = Date.now() + 3000;
    while (service.busy() && Date.now() < deadline) { await new Promise((resolve) => setTimeout(resolve, 2)); }
    assert.equal(service.busy(), false, 'image generation settled');
    return service.state().jobs[0];
  };
  return { root, service, documents, document, source, calls, states, settled };
}

test('generated images attach to the latest document without replacing edits made during generation', async (t) => {
  const h = harness(t, { onCreate: () => {
    h.documents.edit(h.document.id, 0, [{ op: 'set-document', title: 'Edited while generating' }]);
  } });
  h.service.start({ documentId: h.document.id, prompt: 'An orange circle', seed: 42 });
  const job = await h.settled();
  assert.equal(job.state, 'completed', job.error);
  const current = h.documents.read(h.document.id);
  assert.equal(current.document.title, 'Edited while generating');
  assert.equal(current.document.revision, 2);
  assert.equal(current.document.layers.length, 2);
  assert.equal(current.document.layers[1].id, job.layerId);
  assert.equal(h.calls.some((call) => call.method === 'DELETE'), false);
  assert.equal(JSON.parse(h.calls.find((call) => call.method === 'POST')!.body).seed, 42);
});

test('connection URL, credential and job profile are snapshotted even when configuration changes', async (t) => {
  const h = harness(t, { onCreate: () => {
    h.source.baseUrl = 'http://other.invalid/v1';
    h.source.apiKey = 'changed-credential';
    h.service.configure({ ...defaultImageProfile(), sourceId: h.source.id, steps: 2 });
  } });
  h.service.start({ documentId: h.document.id, prompt: 'Snapshot' });
  const job = await h.settled();
  assert.equal(job.state, 'completed', job.error);
  assert.equal(job.profile.steps, 9);
  assert.equal(h.service.state().profile.steps, 2);
  assert.ok(h.calls.every((call) => call.url.startsWith('http://localhost:6781/v1/')));
  assert.ok(h.calls.every((call) => call.authorization === 'Bearer test-secret-do-not-display'));
  assert.equal(JSON.stringify(h.states).includes('test-secret-do-not-display'), false);
});

test('cancellation after server acceptance deletes only that job and attaches nothing', async (t) => {
  let cancelled = false;
  const h = harness(t, { status: 'queued', onProgress: (state) => {
    if (!cancelled && state.jobs[0]?.phase === 'queued') {
      cancelled = true;
      queueMicrotask(() => h.service.cancel(state.jobs[0].id));
    }
  } });
  h.service.start({ documentId: h.document.id, prompt: 'Cancel' });
  const job = await h.settled();
  assert.equal(job.state, 'cancelled');
  assert.deepEqual(h.calls.filter((call) => call.method === 'DELETE').map((call) => call.url), ['http://localhost:6781/v1/images/remote-1']);
  assert.equal(h.documents.read(h.document.id).document.layers.length, 1);
});

test('cancellation during accepted POST captures its response id before deleting the remote job', async (t) => {
  let releasePost!: (response: Response) => void;
  let posted!: () => void;
  const accepted = new Promise<void>((resolve) => { posted = resolve; });
  let postSignal: AbortSignal | null | undefined;
  const h = harness(t, { fetcher: (async (input, init) => {
    if (String(input).endsWith('/images/models')) { return json({ data: [{ id: defaultImageProfile().model }] }); }
    if (init?.method === 'POST') {
      postSignal = init.signal;
      posted();
      return new Promise<Response>((resolve) => { releasePost = resolve; });
    }
    if (init?.method === 'DELETE') { return json({ status: 'cancelled' }); }
    throw new Error('No download or poll should happen after cancellation.');
  }) as typeof fetch });
  const started = h.service.start({ documentId: h.document.id, prompt: 'Cancel while accepting' });
  await accepted;
  h.service.cancel(started.jobs[0].id);
  assert.equal(postSignal?.aborted, false, 'user cancellation must not discard the accepted job id');
  releasePost(json({ id: 'accepted-remote', status: 'queued' }));
  const job = await h.settled();
  assert.equal(job.state, 'cancelled');
  assert.deepEqual(h.calls.filter((call) => call.method === 'DELETE').map((call) => call.url), ['http://localhost:6781/v1/images/accepted-remote']);
  assert.equal(h.documents.read(h.document.id).document.layers.length, 1);
});

test('notification failures cannot orphan a running request or turn success into failure', async (t) => {
  const h = harness(t, { onProgress: () => { throw new Error('Renderer disappeared'); } });
  assert.doesNotThrow(() => h.service.start({ documentId: h.document.id, prompt: 'Finish despite renderer' }));
  assert.equal((await h.settled()).state, 'completed');
});

test('Beholdd model limits reject unsupported requests before starting GPU work', (t) => {
  const h = harness(t);
  assert.throws(() => h.service.start({ documentId: h.document.id, prompt: 'p'.repeat(4001) }), /4,000/);
  assert.throws(() => validateImageProfile({ ...defaultImageProfile(), steps: 1 }), /2 to 20/);
  assert.throws(() => validateImageProfile({ ...defaultImageProfile(), steps: 21 }), /2 to 20/);
  assert.equal(h.calls.length, 0);
});

test('deleting a document while generating does not recreate it or attach an orphan', async (t) => {
  const h = harness(t, { onCreate: () => { h.documents.remove(h.document.id); } });
  h.service.start({ documentId: h.document.id, prompt: 'Deleted document' });
  const job = await h.settled();
  assert.equal(job.state, 'failed');
  assert.equal(h.documents.list().length, 0);
  assert.equal(h.calls.filter((call) => call.method === 'DELETE').length, 1);
});

test('invalid server JSON and credentials cannot leak through generation error reporting', async (t) => {
  const h = harness(t, { fetcher: (async () => new Response('test-secret-do-not-display: invalid private server payload')) as typeof fetch });
  h.service.start({ documentId: h.document.id, prompt: 'Invalid response' });
  const job = await h.settled();
  assert.equal(job.state, 'failed');
  assert.equal(job.error, 'The image server returned invalid JSON.');
  assert.equal(JSON.stringify(h.states).includes('test-secret-do-not-display'), false);
});

test('image response sizes are bounded even when no content length is supplied', async () => {
  await assert.rejects(() => boundedImageResponse(new Response(new Uint8Array(5), { headers: { 'content-length': '5' } }), 4), /size limit/);
  await assert.rejects(() => boundedImageResponse(new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(3)); controller.enqueue(new Uint8Array(3)); controller.close();
  } })), 4), /size limit/);
  assert.deepEqual(await boundedImageResponse(new Response(new Uint8Array([1, 2, 3])), 4), Buffer.from([1, 2, 3]));
});

test('only one request runs and shutdown drains accepted remote jobs', async (t) => {
  const h = harness(t, { status: 'queued' });
  h.service.start({ documentId: h.document.id, prompt: 'One' });
  assert.throws(() => h.service.start({ documentId: h.document.id, prompt: 'Two' }), /already generating/);
  await h.service.stopAndDrain();
  assert.equal(h.service.busy(), false);
  assert.equal(h.service.state().jobs[0].state, 'cancelled');
  assert.throws(() => h.service.start({ documentId: h.document.id, prompt: 'Restart' }), /shutting down/);
});

test('a job must persist before any network or GPU work starts', (t) => {
  const h = harness(t);
  const state = h.service.state();
  const path = join(h.root, 'generation.json');
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => h.service.start({ documentId: h.document.id, prompt: 'Do not submit' }), /history could not be saved/);
  assert.equal(h.service.busy(), false);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.service.state(), state);
});

test('OpenAI image responses use the same validated document attachment path', async (t) => {
  const h = harness(t, { fetcher: (async () => json({ data: [{ b64_json: PNG.toString('base64') }] })) as typeof fetch });
  h.source.kind = 'openai';
  h.service.configure({ ...defaultImageProfile(), sourceId: h.source.id, adapter: 'openai', model: 'gpt-image-1' });
  h.service.start({ documentId: h.document.id, prompt: 'Hosted generation' });
  const job = await h.settled();
  assert.equal(job.state, 'completed', job.error);
  const request = JSON.parse(h.calls[0].body);
  assert.equal(request.output_format, 'png');
  assert.equal(request.response_format, undefined);
  assert.equal(h.calls[0].url.endsWith('/images/generations'), true);
  h.service.configure({ ...defaultImageProfile(), sourceId: h.source.id, adapter: 'openai', model: 'chatgpt-image-latest' });
  h.service.start({ documentId: h.document.id, prompt: 'ChatGPT image alias' });
  assert.equal((await h.settled()).state, 'completed');
  assert.equal(JSON.parse(h.calls.at(-1)!.body).output_format, 'png');
  assert.equal(JSON.parse(h.calls.at(-1)!.body).response_format, undefined);
});

test('model, prompt and seed persist after restart and interrupted jobs cannot attach later', async (t) => {
  const h = harness(t);
  h.service.start({ documentId: h.document.id, prompt: 'A remembered landscape', seed: 17 });
  assert.equal((await h.settled()).state, 'completed');
  const path = join(h.root, 'generation.json');
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.jobs[0].prompt, 'A remembered landscape');
  assert.equal(saved.jobs[0].seed, 17);
  saved.jobs.push({ ...saved.jobs[0], id: 'image-interrupted', state: 'running', phase: 'denoising' });
  saved.jobs[0].apiKey = 'must-not-rehydrate';
  writeFileSync(path, JSON.stringify(saved));
  const reopened = new ImageGenerationService(path, { source: () => h.source, assertDocument() {},
    attach() { throw new Error('A restored job must not attach anything.'); }, notify() {} });
  assert.equal(reopened.state().jobs[0].state, 'completed');
  assert.equal(reopened.state().jobs[1].state, 'failed');
  assert.match(reopened.state().jobs[1].error!, /interrupted/);
  assert.equal(JSON.stringify(reopened.state()).includes('must-not-rehydrate'), false);
  assert.equal(reopened.busy(), false);
});

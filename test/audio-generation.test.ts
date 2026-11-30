import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ProviderConfig } from '../src/api/types';
import { defaultAudioProfiles, validateAudioGenerationRequest, validateAudioProfile,
  type AudioGenerationKind, type AudioGenerationRequest, type AudioGenerationState } from '../src/api/audioGeneration';
import { newAudioTrack } from '../src/api/audioEditor';
import { AudioDocumentStore } from '../src/main/audioDocuments';
import { AudioGenerationService, boundedAudioResponse } from '../src/main/audioGeneration';

const json = (value: unknown): Response => new Response(JSON.stringify(value));
function wave(kind: AudioGenerationKind = 'music', seconds = 0.1): Buffer {
  const rate = kind === 'speech' ? 24_000 : 48_000;
  const channels = kind === 'music' ? 2 : 1;
  const bytes = Buffer.alloc(44 + Math.round(rate * seconds) * channels * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * channels * 2, 28);
  bytes.writeUInt16LE(channels * 2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}
function catalog() {
  return { data: Object.values(defaultAudioProfiles()).map((profile) => ({ id: profile.model, kinds: [profile.kind],
    supported_fields: [...(profile.kind === 'speech' ? ['voice'] : ['seconds', 'steps', 'seed']),
      ...(profile.kind === 'music' ? ['bpm', 'lyrics'] : [])], voices: profile.kind === 'speech' ? ['af_heart', 'am_michael'] : [],
  })) };
}
function harness(t: test.TestContext, options: {
  onCreate?: () => void;
  notify?: (state: AudioGenerationState) => void;
  fetcher?: typeof fetch;
  audio?: Buffer;
  models?: unknown;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-audio-generation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const documents = new AudioDocumentStore(join(root, 'documents'));
  const document = documents.create({ title: 'Original' }).document;
  const source = { id: 'source', name: 'Test', kind: 'beholdd', baseUrl: 'http://localhost:6781/v1',
    apiKey: 'test-secret-do-not-display', models: [], supportsStreaming: true } as ProviderConfig;
  const calls: { url: string; method: string; authorization: string | null; body: string }[] = [];
  const states: AudioGenerationState[] = [];
  let generatedKind: AudioGenerationKind = 'music';
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', authorization: new Headers(init?.headers).get('Authorization'), body: String(init?.body ?? '') });
    assert.equal(init?.redirect, 'error');
    if (options.fetcher) { return options.fetcher(input, init); }
    if (url.endsWith('/audio/models')) { return json(options.models ?? catalog()); }
    if (init?.method === 'DELETE') { return json({ status: 'cancelled' }); }
    if (init?.method === 'POST') {
      generatedKind = JSON.parse(String(init.body)).kind;
      options.onCreate?.();
      return json({ id: 'remote-1', status: 'completed', output: { seed: 123 } });
    }
    if (url.endsWith('/content')) { return new Response(options.audio ?? wave(generatedKind)); }
    throw new Error('Unexpected request.');
  }) as typeof fetch;
  const dependencies = {
    source: (id: string) => id === source.id ? source : undefined,
    assertDestination: (request: AudioGenerationRequest) => {
      if (!documents.read(request.documentId).document.tracks.some((track) => track.id === request.trackId)) {
        throw new Error('The destination track no longer exists.');
      }
    },
    attach: (request: AudioGenerationRequest, name: string, dataUrl: string) => {
      const current = documents.read(request.documentId);
      return documents.importAudio(request.documentId, current.document.revision,
        { name, dataUrl, trackId: request.trackId, start: request.start }).document.clips.at(-1)!.id;
    },
    notify: (state: AudioGenerationState) => { states.push(state); options.notify?.(state); }, fetch: fetcher, pollMs: 1,
  };
  const service = new AudioGenerationService(join(root, 'generation.json'), dependencies);
  for (const profile of Object.values(defaultAudioProfiles())) { service.configure({ ...profile, sourceId: source.id }); }
  const settled = async () => {
    const deadline = Date.now() + 3000;
    while (service.busy() && Date.now() < deadline) { await new Promise((resolve) => setTimeout(resolve, 2)); }
    assert.equal(service.busy(), false, 'audio generation settled');
    return service.state().jobs[0];
  };
  const start = (overrides: Partial<AudioGenerationRequest> = {}) => service.start({ documentId: document.id, trackId: 'track-1',
    kind: 'music', start: 1, prompt: 'A gentle piano melody', ...overrides });
  return { root, service, dependencies, documents, document, source, calls, states, settled, start };
}

test('music, effects, and speech use exact backend fields and insert on the requested track and time', async (t) => {
  const h = harness(t);
  for (const kind of ['music', 'effects', 'speech'] as const) {
    h.start({ kind, ...(kind === 'speech' ? {} : { seed: 42 }), ...(kind === 'music' ? { bpm: 120, lyrics: 'A short song' } : {}) });
    const job = await h.settled();
    assert.equal(job.state, 'completed', job.error);
    assert.equal(job.seconds, 0.1);
    assert.equal(job.seed, kind === 'speech' ? undefined : 123, 'Speech does not expose an unused backend queue seed.');
    const body = JSON.parse(h.calls.filter((call) => call.method === 'POST').at(-1)!.body);
    const profile = defaultAudioProfiles()[kind];
    assert.deepEqual(body, { model: profile.model, kind, prompt: 'A gentle piano melody',
      ...(kind === 'speech' ? { voice: 'af_heart' } : { seconds: profile.seconds, steps: profile.steps, seed: 42 }),
      ...(kind === 'music' ? { bpm: 120, lyrics: 'A short song' } : {}) });
    const clip = h.documents.read(h.document.id).document.clips.at(-1)!;
    assert.equal(clip.id, job.clipId); assert.equal(clip.start, 1); assert.equal(clip.trackId, 'track-1');
  }
  assert.equal(h.calls.some((call) => call.method === 'DELETE'), false);
});

test('generation preserves newer edits and keeps the original destination and captured connection', async (t) => {
  const h = harness(t, { onCreate: () => {
    h.documents.edit(h.document.id, 0, [{ op: 'set-document', title: 'Edited during generation' }, { op: 'add-track', track: newAudioTrack('other') }]);
    h.source.baseUrl = 'http://other.invalid/v1'; h.source.apiKey = 'new-secret';
    h.service.configure({ ...defaultAudioProfiles().music, sourceId: h.source.id, seconds: 20 });
  } });
  const other = h.documents.create({ title: 'Another session' }).document;
  h.start();
  const job = await h.settled();
  assert.equal(job.state, 'completed', job.error);
  const current = h.documents.read(h.document.id).document;
  assert.equal(current.title, 'Edited during generation'); assert.equal(current.revision, 2);
  assert.equal(current.clips[0].trackId, 'track-1'); assert.equal(h.documents.read(other.id).document.clips.length, 0);
  assert.equal(job.profile.seconds, 30); assert.equal(h.service.state().profiles.music.seconds, 20);
  assert.ok(h.calls.every((call) => call.url.startsWith('http://localhost:6781/v1/') && call.authorization === 'Bearer test-secret-do-not-display'));
  assert.equal(JSON.stringify(h.states).includes('test-secret-do-not-display'), false);
  assert.equal(readFileSync(join(h.root, 'generation.json'), 'utf8').includes('new-secret'), false);
});

test('cancelling during accepted POST captures its id, deletes only that job, and never attaches', async (t) => {
  let release!: (response: Response) => void;
  let posted!: () => void;
  let postSignal: AbortSignal | null | undefined;
  const accepted = new Promise<void>((resolve) => { posted = resolve; });
  const h = harness(t, { fetcher: (async (input, init) => {
    if (String(input).endsWith('/models')) { return json(catalog()); }
    if (init?.method === 'POST') {
      postSignal = init.signal; posted(); return new Promise<Response>((resolve) => { release = resolve; });
    }
    if (init?.method === 'DELETE') { return json({ status: 'cancelled' }); }
    throw new Error('No download or polling after cancellation.');
  }) as typeof fetch });
  const started = h.start(); await accepted;
  assert.throws(() => h.start(), /already generating/);
  h.service.cancel(started.jobs[0].id);
  assert.equal(postSignal?.aborted, false);
  release(json({ id: 'accepted-job', status: 'queued' }));
  assert.equal((await h.settled()).state, 'cancelled');
  assert.deepEqual(h.calls.filter((call) => call.method === 'DELETE').map((call) => call.url), ['http://localhost:6781/v1/audio/generations/accepted-job']);
  assert.equal(h.documents.read(h.document.id).document.clips.length, 0);
  await h.service.stopAndDrain(); assert.throws(() => h.start(), /shutting down/);
});

test('missing documents and deleted destination tracks cannot receive or recreate generated clips', async (t) => {
  for (const removeDocument of [false, true]) {
    const h = harness(t, { onCreate: () => {
      if (removeDocument) { h.documents.remove(h.document.id); }
      else { h.documents.edit(h.document.id, 0, [{ op: 'remove-track', trackId: 'track-1' }]); }
    } });
    h.start(); const job = await h.settled(); assert.equal(job.state, 'failed');
    assert.equal(h.calls.filter((call) => call.method === 'DELETE').length, 1);
    if (removeDocument) { assert.equal(h.documents.list().length, 0); }
    else { assert.equal(h.documents.read(h.document.id).document.clips.length, 0); }
  }
  const h = harness(t);
  assert.throws(() => h.start({ trackId: 'missing' }), /track/);
  assert.equal(h.calls.length, 0);
});

test('unsupported models, kinds, fields and voices fail before job submission', async (t) => {
  for (const models of [
    { data: [] }, { data: [{ id: defaultAudioProfiles().music.model, kinds: ['effects'], supported_fields: [] }] },
    { data: [{ id: defaultAudioProfiles().music.model, kinds: ['music'], supported_fields: ['model', 'kind', 'prompt'] }] },
  ]) {
    const h = harness(t, { models }); h.start();
    assert.equal((await h.settled()).state, 'failed'); assert.equal(h.calls.some((call) => call.method === 'POST'), false);
  }
  const h = harness(t);
  h.service.configure({ ...defaultAudioProfiles().speech, sourceId: h.source.id, voice: 'missing-voice' });
  h.start({ kind: 'speech' }); assert.match((await h.settled()).error!, /voice/);
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
});

test('request and profile limits reject invalid work before network submission', (t) => {
  const h = harness(t);
  for (const request of [{ prompt: 'p'.repeat(4001) }, { lyrics: 'l'.repeat(4097) }, { kind: 'speech', seed: 0 },
    { kind: 'effects', bpm: 120 }, { kind: 'effects', lyrics: 'No' }, { start: NaN }, { start: -1 }, { seed: 0x100000000 }]) {
    assert.throws(() => h.start(request as Partial<AudioGenerationRequest>));
  }
  assert.equal(validateAudioGenerationRequest({ documentId: h.document.id, trackId: 'track-1', kind: 'music', start: 0,
    prompt: 'Valid', lyrics: 'l'.repeat(4096) }).lyrics!.length, 4096);
  for (const profile of [{ ...defaultAudioProfiles().music, seconds: 9 }, { ...defaultAudioProfiles().music, steps: 21 },
    { ...defaultAudioProfiles().effects, seconds: 31 }, { ...defaultAudioProfiles().effects, steps: 101 }]) {
    assert.throws(() => validateAudioProfile(profile));
  }
  assert.equal(h.calls.length, 0);
});

test('invalid JSON and credential-bearing network errors do not enter saved or reported errors', async (t) => {
  for (const fetcher of [
    (async () => new Response('test-secret-do-not-display: private response payload')) as typeof fetch,
    (async () => { throw new Error('Bearer test-secret-do-not-display https://private.invalid/private'); }) as typeof fetch,
    (async () => new Response('{"private":"test-secret-do-not-display"}', { status: 500 })) as typeof fetch,
  ]) {
    const h = harness(t, { fetcher }); h.start(); const job = await h.settled(); assert.equal(job.state, 'failed');
    assert.doesNotMatch(JSON.stringify(h.states), /test-secret-do-not-display|private\.invalid|private response/);
    assert.doesNotMatch(readFileSync(join(h.root, 'generation.json'), 'utf8'), /test-secret-do-not-display|private\.invalid/);
  }
});

test('bounded downloads and invalid WAV formats are rejected without attachment', async (t) => {
  await assert.rejects(() => boundedAudioResponse(new Response('x', { headers: { 'content-length': '101' } }), 100), /size limit/);
  await assert.rejects(() => boundedAudioResponse(new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(3)); controller.enqueue(new Uint8Array(3)); controller.close();
  } })), 4), /size limit/);
  assert.deepEqual(await boundedAudioResponse(new Response(new Uint8Array([1, 2])), 4), Buffer.from([1, 2]));
  const floating = wave(); floating.writeUInt16LE(3, 20); floating.writeUInt16LE(32, 34);
  floating.writeUInt16LE(8, 32); floating.writeUInt32LE(384000, 28); floating.writeFloatLE(Infinity, 44);
  for (const audio of [wave('speech'), wave().subarray(0, -1), floating, wave('music', 30.1)]) {
    const h = harness(t, { audio }); h.start(); assert.equal((await h.settled()).state, 'failed');
    assert.equal(h.documents.read(h.document.id).document.clips.length, 0);
    assert.equal(h.calls.filter((call) => call.method === 'DELETE').length, 1);
  }
});

test('job persistence must succeed before network or GPU work starts', (t) => {
  const h = harness(t); const before = h.service.state(); const path = join(h.root, 'generation.json');
  rmSync(path); mkdirSync(path);
  assert.throws(() => h.start()); assert.equal(h.service.busy(), false); assert.equal(h.calls.length, 0);
  assert.deepEqual(h.service.state(), before);
});

test('saved jobs restore bounded metadata and interrupted jobs cannot resume or leak extra fields', async (t) => {
  const h = harness(t); h.start(); assert.equal((await h.settled()).state, 'completed');
  const path = join(h.root, 'generation.json'); const saved = JSON.parse(readFileSync(path, 'utf8'));
  saved.jobs.push({ ...saved.jobs[0], id: 'interrupted', state: 'running' }); saved.jobs[0].apiKey = 'must-not-rehydrate';
  writeFileSync(path, JSON.stringify(saved));
  const reopened = new AudioGenerationService(path, { ...h.dependencies, attach() { throw new Error('Cannot attach restored work.'); } });
  assert.equal(reopened.state().jobs[0].state, 'completed'); assert.equal(reopened.state().jobs[1].state, 'failed');
  assert.match(reopened.state().jobs[1].error!, /interrupted/); assert.equal(reopened.busy(), false);
  assert.equal(JSON.stringify(reopened.state()).includes('must-not-rehydrate'), false);
  writeFileSync(path, 'broken'); const corrupt = new AudioGenerationService(path, h.dependencies);
  assert.throws(() => corrupt.configure(defaultAudioProfiles().music), /could not be read/);
  assert.throws(() => corrupt.start({}), /could not be read/);
  assert.equal(readFileSync(path, 'utf8'), 'broken');
});

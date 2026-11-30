import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  GeneratorQueue,
  firstOutput,
  loadWorkflow,
  substituteWorkflow,
} from '../src/main/generatorQueue';
import { labelFromPrompt, type GeneratorBinding, type GeneratorQueueState, type GeneratorSpec } from '../src/api/generators';
import { generatorSpec } from '../src/api/universeCatalog';

/**
 * The render queue.
 *
 * Tested against a scripted fetch rather than a backend, because the behaviour that matters is
 * all in the queue: that one job runs at a time, that cancelling stops a render without leaving
 * a take behind, that a failure says something a person can act on, and that a restart does not
 * leave a job claiming to be running forever.
 */

const spec = (over: Partial<GeneratorSpec> = {}): GeneratorSpec => ({
  id: 'test-video',
  name: 'Test video',
  kind: 'video',
  adapter: 'openai-video',
  note: 'For tests.',
  capabilities: { maxWidth: 1280, maxHeight: 720, maxSeconds: 5, fps: 24, audio: false, imageToVideo: true, vramGibEstimate: 0 },
  ...over,
});

const binding = (over: Partial<GeneratorBinding> = {}): GeneratorBinding => ({
  generatorId: 'test-video',
  enabled: true,
  endpoint: 'http://127.0.0.1:9/v1',
  unit: '',
  workflow: '',
  model: 'test-model',
  credentialRef: '',
  ...over,
});

/** A fetch that answers the OpenAI video shape, with the status sequence the test wants. */
function scriptedFetch(options: {
  statuses?: string[];
  bytes?: Buffer;
  onCreate?: () => void;
  createStatus?: number;
  contentType?: string;
  progress?: number;
} = {}) {
  const statuses = options.statuses ?? ['completed'];
  let polls = 0;
  const calls: string[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });

    if (url.endsWith('/videos') && init?.method === 'POST') {
      options.onCreate?.();
      if (options.createStatus && options.createStatus >= 400) {
        return new Response('{"error":"no such model"}', { status: options.createStatus });
      }
      return new Response(JSON.stringify({ id: 'remote-1', status: statuses[0] }), { status: 200 });
    }
    if (url.includes('/videos/remote-1/content')) {
      return new Response(options.bytes ?? Buffer.from('MP4BYTES'), {
        status: 200,
        headers: { 'content-type': options.contentType ?? 'video/mp4' },
      });
    }
    if (url.includes('/videos/remote-1')) {
      const status = statuses[Math.min(++polls, statuses.length - 1)];
      return new Response(JSON.stringify({ id: 'remote-1', status, progress: options.progress ?? 50 }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetcher, calls };
}

interface Harness {
  queue: GeneratorQueue;
  takes: { productionId: string; shotId: string; take: Record<string, unknown> }[];
  states: GeneratorQueueState[];
  root: string;
  settled(): Promise<GeneratorQueueState>;
}

function harness(t: test.TestContext, options: Parameters<typeof scriptedFetch>[0] & {
  spec?: GeneratorSpec;
  binding?: GeneratorBinding;
  resolveError?: string;
  fetch?: typeof fetch;
  validateDestination?: (productionId: string, shotId: string) => void;
  addTake?: (productionId: string, shotId: string, take: Record<string, unknown>) => void;
  mediaLimitBytes?: number;
  jobTimeoutMs?: number;
  sourceCredential?: (sourceId: string) => string;
  prepareBeholdd?: (binding: GeneratorBinding, signal: AbortSignal) => Promise<void>;
} = {}): Harness {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-'));
  const takes: Harness['takes'] = [];
  const states: GeneratorQueueState[] = [];
  const { fetcher } = scriptedFetch(options);

  const queue = new GeneratorQueue(join(root, 'queue.json'), {
    assetsDir: (productionId) => join(root, 'assets', productionId),
    oneOffDir: () => join(root, 'one-offs'),
    resolve: () => {
      if (options.resolveError) throw new Error(options.resolveError);
      return { spec: options.spec ?? spec(), binding: options.binding ?? binding() };
    },
    addTake: options.addTake ?? ((productionId, shotId, take) => takes.push({ productionId, shotId, take })),
    validateDestination: options.validateDestination,
    // Cloned, because the queue mutates its job objects in place: holding the references would
    // mean every recorded "snapshot" showed the final state and a progress test would pass or
    // fail for the wrong reason.
    notify: (state) => states.push(JSON.parse(JSON.stringify(state)) as GeneratorQueueState),
    fetch: options.fetch ?? fetcher,
    startUnit: async () => undefined,
    pollMs: 5,
    mediaLimitBytes: options.mediaLimitBytes,
    jobTimeoutMs: options.jobTimeoutMs,
    sourceCredential: options.sourceCredential,
    prepareBeholdd: options.prepareBeholdd,
  });
  t.after(async () => {
    queue.stop();
    for (let attempt = 0; queue.busy() && attempt < 200; attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(queue.busy(), false, 'test teardown must wait for queue work to stop');
    rmSync(root, { recursive: true, force: true });
  });

  /** Wait until nothing is queued or running, so a test asserts on a settled queue. */
  const settled = async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const state = queue.state();
      if (!state.jobs.some((job) => job.state === 'queued' || job.state === 'running')) return state;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('the queue never settled');
  };

  return { queue, takes, states, root, settled };
}

// ------------------------------------------------------------------ queueing

test('a render needs a prompt, and a destination that is whole or absent', (t) => {
  const { queue } = harness(t);
  assert.throws(() => queue.enqueue({ generatorId: 'test-video' }), /needs a prompt/);
  // Half a destination would put the bytes somewhere nothing points at.
  assert.throws(
    () => queue.enqueue({ generatorId: 'test-video', prompt: 'a', productionId: 'prod-1' }),
    /not half of each/
  );
  assert.throws(
    () => queue.enqueue({ generatorId: 'test-video', prompt: 'a', shotId: 'shot-1' }),
    /not half of each/
  );
});

test('a request is fitted to the generator before it is queued, and says what it changed', (t) => {
  const { queue } = harness(t);
  const job = queue.enqueue({ generatorId: 'test-video', prompt: 'wide shot', width: 3840, height: 2160, seconds: 30 });
  assert.equal(job.request.width, 1280);
  assert.equal(job.request.seconds, 5);
  // Carried on the job so it is read next to the thing that was asked for, not after the file
  // arrives looking wrong.
  assert.ok(job.notes.some((note) => /tops out/.test(note)));
  assert.ok(job.notes.some((note) => /Shortened/.test(note)));
});

test('a generator that cannot be used refuses at the point of queueing', (t) => {
  const { queue } = harness(t, { resolveError: 'Test video is not switched on.' });
  assert.throws(() => queue.enqueue({ generatorId: 'test-video', prompt: 'a' }), /not switched on/);
  assert.equal(queue.state().jobs.length, 0, 'a refused render must not sit in the queue');
});

test('a job is labelled from its prompt when nothing better is given', (t) => {
  const { queue } = harness(t);
  const job = queue.enqueue({ generatorId: 'test-video', prompt: 'A lighthouse at dusk\nslow push in' });
  assert.equal(job.label, 'A lighthouse at dusk');
  const named = queue.enqueue({ generatorId: 'test-video', prompt: 'x', label: 'The coast' });
  assert.equal(named.label, 'The coast');
});

test('labelFromPrompt takes the first line and keeps it short', () => {
  assert.equal(labelFromPrompt('one\ntwo'), 'one');
  assert.equal(labelFromPrompt(''), 'Untitled render');
  assert.equal(labelFromPrompt('x'.repeat(100)).length, 60);
});

// ------------------------------------------------------------------ running

test('a shot render finishes, lands in the assets, and becomes a take', async (t) => {
  const movie = harness(t);
  const job = movie.queue.enqueue({
    generatorId: 'test-video',
    prompt: 'the coast',
    productionId: 'prod-1',
    shotId: 'shot-1',
    seconds: 4,
    seed: 99,
  });
  const state = await movie.settled();
  const done = state.jobs.find((entry) => entry.id === job.id)!;
  assert.equal(done.state, 'done');
  assert.equal(done.progress, 1);

  // Relative, like every other asset path, so a production survives the library moving.
  assert.equal(done.outputPath, `${job.id}.mp4`);
  assert.ok(!done.outputPath!.startsWith('/'));
  assert.equal(readFileSync(join(movie.root, 'assets', 'prod-1', done.outputPath!), 'utf8'), 'MP4BYTES');

  assert.equal(movie.takes.length, 1);
  const take = movie.takes[0].take;
  assert.equal(movie.takes[0].shotId, 'shot-1');
  assert.equal(take.path, done.outputPath);
  // The take records what it was actually made from; that is what makes it reproducible.
  assert.equal(take.prompt, 'the coast');
  assert.equal(take.seed, undefined, 'OpenAI-shaped video APIs do not accept or report a seed');
  assert.ok(done.notes.some((note) => /does not support a seed/.test(note)));
  assert.deepEqual(take.author, { kind: 'generator', name: 'Test video' });
});

test('a one-off lands in its own library and never touches a production', async (t) => {
  const movie = harness(t);
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a lighthouse' });
  const state = await movie.settled();
  assert.equal(movie.takes.length, 0, 'a one-off must not be written into any film');
  assert.equal(state.oneOffs.length, 1);
  const take = state.oneOffs[0];
  assert.equal(take.label, 'a lighthouse');
  assert.ok(existsSync(join(movie.root, 'one-offs', take.path)));
  assert.equal(state.jobs[0].productionId, null);
});

test('the queue runs one job at a time', async (t) => {
  let concurrent = 0;
  let peak = 0;
  const movie = harness(t, {
    statuses: ['queued', 'in_progress', 'completed'],
    onCreate: () => {
      concurrent += 1;
      peak = Math.max(peak, concurrent);
      // Each create is paired with the content fetch that ends that job; decrementing on the
      // next create is enough to see an overlap if one ever happens.
      setTimeout(() => { concurrent -= 1; }, 0);
    },
  });
  for (const prompt of ['one', 'two', 'three']) movie.queue.enqueue({ generatorId: 'test-video', prompt });
  const state = await movie.settled();
  assert.equal(peak, 1, 'two renders on one GPU is slower than one, not faster');
  assert.equal(state.jobs.filter((job) => job.state === 'done').length, 3);
});

test('jobs run oldest first even though the list reads newest first', async (t) => {
  const movie = harness(t);
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'first' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'second' });
  const state = await movie.settled();
  assert.deepEqual(state.oneOffs.map((entry) => entry.label).reverse(), ['first', 'second']);
  assert.deepEqual(state.jobs.map((job) => job.label), ['second', 'first'], 'the list is newest first');
});

test('video progress is always reported as a percentage', async (t) => {
  const movie = harness(t, { statuses: ['queued', 'in_progress', 'completed'] });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  await movie.settled();
  const reported = movie.states.map((state) => state.jobs[0]?.progress).filter((value) => value !== undefined);
  assert.ok(reported.some((value) => value === 0.5), `expected a 50% reading, saw ${JSON.stringify(reported)}`);
});

// ------------------------------------------------------------------ cancelling and failing

test('a queued render that is cancelled never starts', async (t) => {
  const movie = harness(t, { statuses: ['queued', 'in_progress', 'completed'] });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'first' });
  const second = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'second' });
  movie.queue.cancel(second.id);
  const state = await movie.settled();
  const cancelled = state.jobs.find((job) => job.id === second.id)!;
  assert.equal(cancelled.state, 'cancelled');
  assert.match(cancelled.error!, /before it started/);
  assert.equal(state.oneOffs.length, 1, 'only the render that ran produced anything');
});

test('cancelling a running render writes no file and is honest about the backend', async (t) => {
  // A backend that keeps working, so the cancel genuinely lands mid-render rather than after it.
  const movie = harness(t, { statuses: ['queued', ...Array<string>(400).fill('in_progress'), 'completed'] });
  const job = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (movie.queue.state().jobs[0].state === 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(movie.queue.state().jobs[0].state, 'running', 'the render should be under way by now');
  movie.queue.cancel(job.id);
  const state = await movie.settled();
  const cancelled = state.jobs.find((entry) => entry.id === job.id)!;
  assert.equal(cancelled.state, 'cancelled');
  // It cannot reach into somebody else's ComfyUI and free the GPU, and does not claim to.
  assert.match(cancelled.error!, /may still be finishing/);
  assert.equal(state.oneOffs.length, 0, 'a take must not appear after cancel was pressed');
  assert.equal(movie.takes.length, 0);
});

test('a backend that refuses says what it said, so the mismatch can be fixed', async (t) => {
  const movie = harness(t, { createStatus: 400 });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /400/);
  assert.match(state.jobs[0].error!, /no such model/);
});

test('a backend that reports failure fails the job rather than waiting forever', async (t) => {
  const movie = harness(t, { statuses: ['queued', 'failed'] });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /reported the render failed/);
});

test('an empty file is a failure, not a take of nothing', async (t) => {
  const movie = harness(t, { bytes: Buffer.alloc(0) });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /empty file/);
  assert.equal(movie.takes.length, 0);
});

test('the extension follows what the backend actually sent', async (t) => {
  const movie = harness(t, { contentType: 'video/webm' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.ok(state.oneOffs[0].path.endsWith('.webm'));
});

// ------------------------------------------------------------------ persistence

test('a job found running at startup did not survive the restart, and says so', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-restart-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'queue.json');
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      jobs: [
        { id: 'job-a', generatorId: 'test-video', state: 'running', progress: 0.4, label: 'half done', notes: [], request: {generatorId:'test-video',prompt:'a'}, shotId: null, productionId: null },
        { id: 'job-b', generatorId: 'test-video', state: 'queued', progress: -1, label: 'waiting', notes: [], request: {generatorId:'test-video',prompt:'a'}, shotId: null, productionId: null },
        { id: 'job-c', generatorId: 'test-video', state: 'done', progress: 1, label: 'finished', notes: [], request: {generatorId:'test-video',prompt:'a'}, shotId: null, productionId: null },
      ],
      oneOffs: [],
    })
  );
  const queue = new GeneratorQueue(path, {
    assetsDir: () => join(root, 'assets'),
    oneOffDir: () => join(root, 'one-offs'),
    resolve: () => ({ spec: spec(), binding: binding() }),
    addTake: () => undefined,
    notify: () => undefined,
  });
  const jobs = queue.state().jobs;
  // A job stuck at "running" forever is indistinguishable from a hung backend.
  assert.equal(jobs.find((job) => job.id === 'job-a')!.state, 'failed');
  assert.match(jobs.find((job) => job.id === 'job-a')!.error!, /restarted while this render/);
  assert.equal(jobs.find((job) => job.id === 'job-b')!.state, 'cancelled');
  assert.equal(jobs.find((job) => job.id === 'job-c')!.state, 'done', 'finished work is left alone');
});

test('an unreadable queue starts empty rather than refusing to start', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-bad-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'queue.json');
  writeFileSync(path, 'half a file');
  const queue = new GeneratorQueue(path, {
    assetsDir: () => join(root, 'assets'),
    oneOffDir: () => join(root, 'one-offs'),
    resolve: () => ({ spec: spec(), binding: binding() }),
    addTake: () => undefined,
    notify: () => undefined,
  });
  assert.deepEqual(queue.state().jobs, []);
});

test('clearing finished jobs keeps the work and only drops the list', async (t) => {
  const movie = harness(t);
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  const file = join(movie.root, 'one-offs', state.oneOffs[0].path);
  const after = movie.queue.clearFinished();
  assert.equal(after.jobs.length, 0);
  assert.equal(after.oneOffs.length, 1, 'the render itself is not a queue entry');
  assert.ok(existsSync(file), 'clearing a list must never delete media');
});

test('deleting a one-off takes its file with it', async (t) => {
  const movie = harness(t);
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  const take = state.oneOffs[0];
  const file = join(movie.root, 'one-offs', take.path);
  assert.ok(existsSync(file));
  const after = movie.queue.removeOneOff(take.id);
  assert.equal(after.oneOffs.length, 0);
  assert.equal(existsSync(file), false);
});

// ------------------------------------------------------------------ ComfyUI workflows

test('a workflow is substituted structurally, so a quoted prompt cannot break the JSON', () => {
  const graph = {
    '3': { inputs: { text: '%prompt%', width: '%width%', steps: 20 }, class_type: 'CLIPTextEncode' },
    '4': { inputs: { seed: '%seed%', note: 'seed is %seed%' } },
  };
  const filled = substituteWorkflow(graph, { prompt: 'a "lighthouse", 50% lit\\n', width: 1280, seed: 7 }) as typeof graph;
  assert.equal(filled['3'].inputs.text, 'a "lighthouse", 50% lit\\n');
  // A placeholder that is the whole value takes that value's type: ComfyUI refuses a string
  // where a node wants an int.
  assert.equal(filled['3'].inputs.width, 1280);
  assert.equal(typeof filled['3'].inputs.width, 'number');
  assert.equal(filled['4'].inputs.seed, 7);
  assert.equal(filled['4'].inputs.note, 'seed is 7', 'a placeholder inside a sentence still interpolates');
  assert.equal(filled['3'].inputs.steps, 20, 'everything else is untouched');
});

test('an unknown placeholder is left alone rather than blanked', () => {
  const filled = substituteWorkflow({ a: '%nonsense%' }, { prompt: 'x' }) as { a: string };
  assert.equal(filled.a, '%nonsense%');
});

test('the editor export is named as the wrong format, because everyone does this once', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-workflow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const request = { generatorId: 'g', prompt: 'p', negative: '', width: 1280, height: 720, seconds: 4, fps: 24, seed: 1 };

  assert.throws(() => loadWorkflow('', request, ''), /no ComfyUI workflow configured/);
  assert.throws(() => loadWorkflow(join(root, 'missing.json'), request, ''), /could not be read/);

  const notJson = join(root, 'bad.json');
  writeFileSync(notJson, 'not json');
  assert.throws(() => loadWorkflow(notJson, request, ''), /Save \(API format\)/);

  const editorExport = join(root, 'editor.json');
  writeFileSync(editorExport, JSON.stringify({ nodes: [], links: [] }));
  assert.throws(() => loadWorkflow(editorExport, request, ''), /editor workflow, not the API format/);

  const api = join(root, 'api.json');
  writeFileSync(api, JSON.stringify({ '1': { class_type: 'Fixture', inputs: { text: '%prompt%', frames: '%frames%' } } }));
  const filled = loadWorkflow(api, request, '') as Record<string, { inputs: Record<string, unknown> }>;
  assert.equal(filled['1'].inputs.text, 'p');
  assert.equal(filled['1'].inputs.frames, 96, 'frames is seconds times fps, which is what a node wants');
});

test('a ComfyUI output is found whatever key the node used for it', () => {
  assert.equal(firstOutput(null), null);
  assert.equal(firstOutput({ '9': { images: [] } }), null);
  assert.equal(firstOutput({ '9': { gifs: [{ filename: 'out.webp', subfolder: 'sub', type: 'output' }] } }), null);
  assert.deepEqual(firstOutput({ '9': { gifs: [{ filename: 'out.mp4', subfolder: 'sub', type: 'output' }] } }), {
    filename: 'out.mp4',
    subfolder: 'sub',
    type: 'output',
  });
  assert.deepEqual(firstOutput({ '9': { videos: [{ filename: 'out.mp4' }] } }), {
    filename: 'out.mp4',
    subfolder: '',
    type: 'output',
  });
});

test('stop is terminal and never submits the next queued render', async (t) => {
  let creates = 0;
  const movie = harness(t, { statuses: ['queued'], onCreate: () => { creates++; } });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'first' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'second' });
  movie.queue.stop();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(creates, 1);
  assert.ok(movie.queue.state().jobs.every((job) => job.state === 'cancelled'));
  assert.throws(() => movie.queue.enqueue({ generatorId: 'test-video', prompt: 'third' }), /shutting down/);
  assert.deepEqual(movie.queue.state().oneOffs, []);
});

test('capacity refuses new work without evicting the running or queued jobs', (t) => {
  const movie = harness(t, { statuses: ['queued'] });
  const first = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'running' });
  for (let index = 1; index < 200; index++) movie.queue.enqueue({ generatorId: 'test-video', prompt: `queued ${index}` });
  assert.throws(() => movie.queue.enqueue({ generatorId: 'test-video', prompt: 'overflow' }), /200 active renders/);
  assert.equal(movie.queue.state().jobs.length, 200);
  assert.equal(movie.queue.state().jobs.find((job) => job.id === first.id)?.state, 'running');
  movie.queue.cancel(first.id);
  assert.equal(movie.queue.state().jobs.find((job) => job.id === first.id)?.state, 'cancelled');
});

test('snapshots cannot mutate the queue and revisions order responses', async (t) => {
  const movie = harness(t, { statuses: ['queued', 'completed'] });
  const job = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'original' });
  job.request.prompt = 'changed externally'; job.state = 'cancelled';
  const state = movie.queue.state();
  state.jobs[0].request.prompt = 'changed snapshot'; state.jobs[0].notes.push('injected');
  await movie.settled();
  assert.equal(movie.queue.state().jobs[0].request.prompt, 'original');
  assert.ok(!movie.queue.state().jobs[0].notes.includes('injected'));
  for (let index = 1; index < movie.states.length; index++) assert.ok(movie.states[index].revision > movie.states[index - 1].revision);
  const take = movie.queue.getOneOff(job.id)!;
  take.path = '../changed';
  assert.notEqual(movie.queue.getOneOff(job.id)?.path, take.path);
});

test('a vanished destination cannot receive or recreate render media', async (t) => {
  let exists = true;
  const movie = harness(t, {
    validateDestination: () => { if (!exists) throw new Error('The shot was deleted.'); },
    onCreate: () => { exists = false; },
  });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a', productionId: 'prod-1', shotId: 'shot-1' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /shot was deleted/);
  assert.equal(existsSync(join(movie.root, 'assets')), false);
  assert.equal(movie.takes.length, 0);
  assert.throws(() => movie.queue.enqueue({ generatorId: 'test-video', prompt: 'b', productionId: 'prod-1', shotId: 'shot-1' }), /shot was deleted/);
});

test('failed take attachment cleans the exclusive media file and cannot report done', async (t) => {
  const movie = harness(t, { addTake: () => { throw new Error('Could not save the production.'); } });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a', productionId: 'prod-1', shotId: 'shot-1' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.equal(state.jobs[0].outputPath, null);
  assert.deepEqual(readdirSync(join(movie.root, 'assets', 'prod-1')), []);
});

test('removing a production cancels only its jobs', async (t) => {
  const movie = harness(t, { statuses: ['queued', 'completed'] });
  const first = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'first', productionId: 'prod-1', shotId: 'shot-1' });
  const second = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'second', productionId: 'prod-1', shotId: 'shot-2' });
  const other = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'other', productionId: 'prod-2', shotId: 'shot-1' });
  movie.queue.cancelProduction('prod-1');
  const state = await movie.settled();
  assert.equal(state.jobs.find((job) => job.id === first.id)?.state, 'cancelled');
  assert.equal(state.jobs.find((job) => job.id === second.id)?.state, 'cancelled');
  assert.equal(state.jobs.find((job) => job.id === other.id)?.state, 'done');
  assert.deepEqual(movie.takes.map((take) => take.productionId), ['prod-2']);
});

test('bounded media downloads fail without publishing partial files', async (t) => {
  const movie = harness(t, { bytes: Buffer.alloc(64), mediaLimitBytes: 8 });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /transfer limit/);
  assert.equal(existsSync(join(movie.root, 'one-offs')), false);
});

test('declared oversized responses are rejected before reading their stream', async (t) => {
  let cancelled = false;
  const movie = harness(t, { mediaLimitBytes: 8, fetch: (async (_url, init) => {
    if (init?.method === 'POST') return Response.json({ id: 'remote-1', status: 'completed' });
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'video/mp4', 'content-length': '1000' } });
  }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  assert.equal((await movie.settled()).jobs[0].state, 'failed');
  assert.equal(cancelled, true);
});

test('cancel interrupts a blocked response stream and timeout never saves late bytes', async (t) => {
  let downloading = false;
  let cancelled = false;
  const movie = harness(t, { jobTimeoutMs: 30, fetch: (async (_url, init) => {
    if (init?.method === 'POST') return Response.json({ id: 'remote-1', status: 'completed' });
    downloading = true;
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { 'content-type': 'video/mp4' } });
  }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(downloading, true); assert.equal(cancelled, true);
  assert.equal(state.jobs[0].state, 'failed');
  assert.equal(state.oneOffs.length, 0);
});

test('a non-video response cannot masquerade as an mp4', async (t) => {
  const movie = harness(t, { contentType: 'text/html', bytes: Buffer.from('<html>error</html>') });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /non-video/);
});

test('one percent progress remains one percent', async (t) => {
  const movie = harness(t, { statuses: ['queued', 'in_progress', 'completed'], progress: 1 });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  await movie.settled();
  assert.ok(movie.states.some((state) => state.jobs[0]?.progress === 0.01));
});

test('Comfy selects final video across output nodes and rejects traversal names', () => {
  assert.equal(firstOutput({ '1': { images: [{ filename: 'preview.png' }] }, '2': { gifs: [{ filename: 'final.mp4' }] } })?.filename, 'final.mp4');
  assert.equal(firstOutput({ '1': { videos: [{ filename: '../outside.mp4' }] } }), null);
});

test('malformed persisted rows do not crash startup or permit deleting outside the library', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-invalid-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'queue.json');
  const outside = join(root, 'keep.txt'); writeFileSync(outside, 'keep');
  writeFileSync(file, JSON.stringify({ version: 1, jobs: [null, [], 2], oneOffs: [null, { id: 'evil', path: '../keep.txt', generatorId: 'test-video', seconds: 5, width: 1280, height: 720 }] }));
  const queue = new GeneratorQueue(file, { assetsDir: () => root, oneOffDir: () => join(root, 'one-offs'), resolve: () => ({ spec: spec(), binding: binding() }), addTake: () => {}, notify: () => {} });
  assert.deepEqual(queue.state().jobs, []);
  assert.deepEqual(queue.removeOneOff('evil').oneOffs, []);
  assert.equal(readFileSync(outside, 'utf8'), 'keep');
});

test('unreadable persisted bytes are preserved even when the queue stops', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-preserve-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'queue.json'); writeFileSync(file, 'unfinished {');
  const queue = new GeneratorQueue(file, { assetsDir: () => root, oneOffDir: () => root, resolve: () => ({ spec: spec(), binding: binding() }), addTake: () => {}, notify: () => {} });
  assert.throws(() => queue.enqueue({ generatorId: 'test-video', prompt: 'a' }), /saved render queue/);
  queue.stop();
  assert.equal(readFileSync(file, 'utf8'), 'unfinished {');
});

test('a symlinked output library is not followed', async (t) => {
  const movie = harness(t);
  const outside = join(movie.root, 'outside'); mkdirSync(outside);
  symlinkSync(outside, join(movie.root, 'one-offs'));
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.deepEqual(readdirSync(outside), []);
});

test('a missing credential fails before submitting and backend errors redact configured secrets', async (t) => {
  const ref = 'ANTIMATTER_MOVIE_TEST_CREDENTIAL';
  const previous = process.env[ref];
  delete process.env[ref];
  t.after(() => { if (previous === undefined) delete process.env[ref]; else process.env[ref] = previous; });
  const absent = harness(t, { binding: binding({ credentialRef: ref }) });
  assert.throws(() => absent.queue.enqueue({ generatorId: 'test-video', prompt: 'a' }), /is not set/);
  process.env[ref] = 'fixture-secret-do-not-display';
  const movie = harness(t, { binding: binding({ credentialRef: ref }), fetch: (async () => new Response(JSON.stringify({ error: process.env[ref] }), { status: 400 })) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  const state = await movie.settled();
  assert.match(state.jobs[0].error!, /\[redacted\]/);
  assert.ok(!state.jobs[0].error!.includes(process.env[ref]!));
});

test('official video requests fit supported duration and orientation without unsupported fields', async (t) => {
  const ref = 'ANTIMATTER_MOVIE_TEST_OFFICIAL_KEY'; process.env[ref] = 'fixture-key';
  t.after(() => { delete process.env[ref]; });
  let body: Record<string, unknown> | null = null;
  const scripted = scriptedFetch();
  const movie = harness(t, { binding: binding({ endpoint: 'https://api.openai.com/v1', credentialRef: ref }),
    fetch: (async (url, init) => { if (init?.method === 'POST') body = JSON.parse(String(init.body)); return scripted.fetcher(url, init); }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a', seconds: 5, seed: 99, negative: 'noise', width: 720, height: 1280 });
  const state = await movie.settled();
  assert.ok(body); assert.equal((body as Record<string, unknown>).seconds, '8');
  assert.equal((body as Record<string, unknown>).size, '720x1280');
  assert.equal((body as Record<string, unknown>).seed, undefined);
  assert.equal((body as Record<string, unknown>).negative, undefined);
  assert.equal(state.jobs[0].seed, null);
  assert.ok(state.jobs[0].notes.some((note) => /negative prompt/.test(note)));
});

test('one-off capacity preserves completed records and refuses new renders', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-library-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'queue.json');
  const oneOffs = Array.from({ length: 500 }, (_, index) => ({ id: `job-${index}`, path: `job-${index}.mp4`, generatorId: 'test-video', seconds: 5, width: 1280, height: 720, label: 'saved', prompt: 'p', seed: null, at: '2026-11-26T00:00:00Z' }));
  writeFileSync(file, JSON.stringify({ version: 1, jobs: [], oneOffs }));
  const queue = new GeneratorQueue(file, { assetsDir: () => root, oneOffDir: () => root, resolve: () => ({ spec: spec(), binding: binding() }), addTake: () => {}, notify: () => {} });
  assert.throws(() => queue.enqueue({ generatorId: 'test-video', prompt: 'overflow' }), /library is full/);
  assert.equal(queue.state().oneOffs.length, 500);
  assert.equal(queue.state().jobs.length, 0);
  assert.equal(queue.getOneOff('job-499')?.path, 'job-499.mp4');
});

test('an enqueue that cannot persist never submits paid work', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-queue-write-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const blocked = join(root, 'blocked'); writeFileSync(blocked, 'regular file');
  let submitted = 0;
  const queue = new GeneratorQueue(join(blocked, 'queue.json'), { assetsDir: () => root, oneOffDir: () => root, resolve: () => ({ spec: spec(), binding: binding() }), addTake: () => {}, notify: () => {}, fetch: (async () => { submitted++; return Response.json({}); }) as typeof fetch });
  assert.throws(() => queue.enqueue({ generatorId: 'test-video', prompt: 'a' }), /Could not save/);
  assert.equal(submitted, 0);
  assert.deepEqual(queue.state().jobs, []);
});

test('Comfy submits a workflow, polls history, and stores the final video with its actual seed', async (t) => {
  const workflowRoot = mkdtempSync(join(tmpdir(), 'antimatter-comfy-protocol-'));
  t.after(() => rmSync(workflowRoot, { recursive: true, force: true }));
  const workflow = join(workflowRoot, 'workflow.json');
  writeFileSync(workflow, JSON.stringify({ '1': { class_type: 'Fixture', inputs: { prompt: '%prompt%', seed: '%seed%', frames: '%frames%' } } }));
  let posted: Record<string, unknown> | null = null;
  const calls: string[] = [];
  const movie = harness(t, { spec: spec({ adapter: 'comfy' }), binding: binding({ endpoint: 'http://127.0.0.1:9', workflow }),
    fetch: (async (url, init) => {
      const address = String(url); calls.push(address);
      if (address.endsWith('/prompt')) { posted = JSON.parse(String(init?.body)); return Response.json({ prompt_id: 'fixture-prompt' }); }
      if (address.endsWith('/history/fixture-prompt')) return Response.json({ 'fixture-prompt': { status: { completed: true, status_str: 'success' }, outputs: { '1': { images: [{ filename: 'preview.png' }] }, '2': { gifs: [{ filename: 'final.mp4', subfolder: 'clips', type: 'output' }] } } } });
      assert.match(address, /filename=final.mp4/);
      return new Response('video payload', { headers: { 'content-type': 'video/mp4' } });
    }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a lighthouse', seed: 19, seconds: 4 });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'done');
  assert.equal(state.oneOffs[0].seed, 19);
  assert.ok(posted); const payload = posted as Record<string, any>;
  assert.equal(payload.prompt['1'].inputs.seed, 19);
  assert.equal(payload.prompt['1'].inputs.prompt, 'a lighthouse');
  assert.equal(calls.length, 3);
});

test('authenticated local service readiness uses the same credential as video submission', async (t) => {
  const ref = 'ANTIMATTER_MOVIE_TEST_UNIT_KEY'; const previous = process.env[ref]; process.env[ref] = 'fixture-unit-key';
  t.after(() => { if (previous === undefined) delete process.env[ref]; else process.env[ref] = previous; });
  let probes = 0;
  const scripted = scriptedFetch();
  const movie = harness(t, { spec: spec({ adapter: 'unit' }), binding: binding({ unit: 'fixture-video.service', credentialRef: ref }),
    fetch: (async (url, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-unit-key');
      if (String(url).endsWith('/models')) { probes++; return Response.json({ data: [] }); }
      return scripted.fetcher(url, init);
    }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a' });
  assert.equal((await movie.settled()).jobs[0].state, 'done');
  assert.equal(probes, 1);
});

test('reference images are refused until an adapter implements upload', (t) => {
  const movie = harness(t);
  assert.throws(() => movie.queue.enqueue({ generatorId: 'test-video', prompt: 'a', firstFrame: '/tmp/reference.png' }), /Reference images are not supported/);
  assert.deepEqual(movie.queue.state().jobs, []);
});

test('Comfy requires the Movie prompt in actual API node inputs before submitting', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-comfy-prompt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workflow = join(root, 'workflow.json');
  writeFileSync(workflow, JSON.stringify({ '1': { class_type: 'Fixture', inputs: { text: 'A baked-in scene' }, _meta: { title: '%prompt%' }, label: '%prompt%' } }));
  let calls = 0;
  const movie = harness(t, { spec: spec({ adapter: 'comfy' }), binding: binding({ endpoint: 'http://127.0.0.1:9', workflow }),
    fetch: (async () => { calls++; throw new Error('should not submit'); }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'My scene', seed: 19 });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.match(state.jobs[0].error!, /Add %prompt% to a prompt node/);
  assert.equal(state.jobs[0].seed, null);
  assert.equal(calls, 0);
});

test('Comfy leaves seed unknown and explains settings not bound to inputs', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-comfy-provenance-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workflow = join(root, 'workflow.json');
  writeFileSync(workflow, JSON.stringify({
    '1': { class_type: 'Fixture', inputs: { text: 'Fixed style: %prompt%; end', seed: 123 },
      _meta: { title: '%seed% %negative% %width% %height% %fps% %seconds% %frames%' } },
  }));
  const posted: Record<string, any>[] = [];
  const movie = harness(t, { spec: spec({ adapter: 'comfy' }), binding: binding({ endpoint: 'http://127.0.0.1:9', workflow }),
    fetch: (async (url, init) => {
      const address = String(url);
      if (address.endsWith('/prompt')) { posted.push(JSON.parse(String(init?.body))); return Response.json({ prompt_id: 'fixture-prompt' }); }
      if (address.endsWith('/history/fixture-prompt')) return Response.json({ 'fixture-prompt': { status: { completed: true }, outputs: { '1': { videos: [{ filename: 'final.mp4' }] } } } });
      return new Response('video payload', { headers: { 'content-type': 'video/mp4' } });
    }) as typeof fetch });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'My scene', seed: 19, negative: 'noise' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'Another scene' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'Shot scene', seed: 29, productionId: 'prod-1', shotId: 'shot-1' });
  const state = await movie.settled();
  assert.ok(state.jobs.every((job) => job.state === 'done' && job.seed === null));
  assert.ok(state.oneOffs.every((take) => take.seed === null));
  assert.equal(movie.takes[0].take.seed, undefined);
  assert.equal(posted[0].prompt['1'].inputs.text, 'Fixed style: My scene; end');
  assert.ok(posted.every((body) => body.prompt['1'].inputs.seed === 123));
  assert.ok(state.jobs.every((job) => job.notes.some((note) => /seed is unknown/.test(note))));
  assert.ok(state.jobs.every((job) => job.notes.some((note) => /workflow controls width, height, duration, frame rate/.test(note))));
  assert.ok(state.jobs.find((job) => job.request.negative === 'noise')!.notes.some((note) => /negative prompt was not applied/.test(note)));
});

test('Wan frame placeholders follow 4n+1 while generic workflows retain exact frame counts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'antimatter-comfy-frames-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workflow = join(root, 'workflow.json');
  writeFileSync(workflow, JSON.stringify({ '1': { class_type: 'Fixture', inputs: { text: '%prompt%', frames: '%frames%' } } }));
  for (const [generatorId, seconds, expected] of [['wan-2-2-comfy', 5, 121], ['wan-2-2-comfy', 4, 97], ['test-video', 5, 120], ['test-video', 4, 96]] as const) {
    const graph = loadWorkflow(workflow, { generatorId, prompt: 'p', negative: '', width: 1280, height: 720, seconds, fps: 24, seed: 1 }, '') as Record<string, { inputs: Record<string, unknown> }>;
    assert.equal(graph['1'].inputs.frames, expected);
  }
});

test('Beholdd video preserves sampled settings and actual output metadata', async (t) => {
  let submitted: Record<string, unknown> = {};
  const settings = binding({ sourceId: 'beholdd', model: 'Wan-AI/Wan2.2-TI2V-5B-Diffusers', steps: 12, guidance: 0 });
  const output = { width: 1280, height: 704, seconds: 4.042, frames: 97, fps: 24, seed: 4_000_000_000, audio: false };
  let polls = 0;
  const movie = harness(t, {
    spec: spec({ adapter: 'beholdd-video', defaults: { width: 1280, height: 704, seconds: 4, steps: 50, guidance: 5 } }), binding: settings,
    fetch: (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/videos/models')) { settings.steps = 30; return Response.json({ data: [{ id: settings.model, available: true }] }); }
      if (init?.method === 'POST') { submitted = JSON.parse(String(init.body)); return Response.json({ id: 'video-1', status: 'queued', phase: 'loading' }); }
      if (url.endsWith('/content')) return new Response('movie bytes', { headers: { 'content-type': 'video/mp4' } });
      return Response.json(++polls === 1 ? { status: 'in_progress', phase: 'generating', progress: 30 }
        : { status: 'completed', phase: 'completed', progress: 100, output, notes: ['Frames aligned to 97.'] });
    }) as typeof fetch,
  });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'A coast at dawn', seed: 4_000_000_000, negative: 'titles' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'done');
  assert.equal(submitted.seed, 4_000_000_000);
  assert.equal(submitted.negative_prompt, 'titles');
  assert.equal(submitted.steps, 12, 'queued sampling survives a later settings change');
  assert.equal(submitted.guidance, 0);
  assert.equal(submitted.size, '1280x704');
  assert.equal(state.oneOffs[0].seconds, 4.042);
  assert.equal(state.jobs[0].outputInfo?.frames, 97);
  assert.ok(movie.states.some((entry) => entry.jobs[0]?.activity === 'Loading Wan 2.2'));
  assert.ok(movie.states.some((entry) => entry.jobs[0]?.activity === 'Generating frames'));
  assert.ok(state.jobs[0].notes.includes('Wan sampling: 12 steps, guidance 0.'));
  assert.equal(JSON.parse(readFileSync(join(movie.root, 'queue.json'), 'utf8')).jobs[0].request.steps, 12);
});

test('native Wan submits supported dimensions and model sampler defaults while preserving explicit settings', async (t) => {
  const wan = generatorSpec('wan-2-2-beholdd')!;
  for (const [width, height, expectedSize, override] of [
    [undefined, undefined, '1280x704', false],
    [704, 1280, '704x1280', false],
    [832, 480, '1280x704', true],
  ] as const) {
    let submitted: Record<string, unknown> = {};
    const movie = harness(t, {
      spec: wan,
      binding: binding({ sourceId: 'beholdd', model: wan.weights!.repoId, ...(override ? { steps: 20, guidance: 1 } : {}) }),
      fetch: (async (input, init) => {
        if (String(input).endsWith('/videos/models')) return Response.json({ data: [{ id: wan.weights!.repoId }] });
        submitted = JSON.parse(String(init?.body));
        return Response.json({ id: 'fixture-job', status: 'failed', error: { message: 'Request recorded' } });
      }) as typeof fetch,
    });
    const job = movie.queue.enqueue({ generatorId: wan.id, prompt: 'A coast', width, height });
    await movie.settled();
    assert.equal(submitted.size, expectedSize);
    assert.equal(submitted.steps, override ? 20 : 50);
    assert.equal(submitted.guidance, override ? 1 : 5);
    assert.equal(job.request.steps, submitted.steps, 'sampler defaults are captured in the persisted request');
    assert.equal(job.request.guidance, submitted.guidance);
  }
});

test('Beholdd cancellation addresses only the submitted video job', async (t) => {
  const cancelled: string[] = []; let polled = false;
  const movie = harness(t, { spec: spec({ adapter: 'beholdd-video' }), binding: binding({ sourceId: 'beholdd' }),
    fetch: (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/videos/models')) return Response.json({ data: [{ id: 'test-model' }] });
      if (init?.method === 'DELETE') { cancelled.push(url); return Response.json({ status: 'cancelled' }); }
      if (init?.method === 'POST') return Response.json({ id: 'our-job', status: 'queued' });
      polled = true; return Response.json({ status: 'in_progress', phase: 'generating' });
    }) as typeof fetch,
  });
  const job = movie.queue.enqueue({ generatorId: 'test-video', prompt: 'A coast' });
  for (let n = 0; !polled && n < 100; n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(polled, true); movie.queue.cancel(job.id);
  await movie.settled();
  for (let n = 0; !cancelled.length && n < 100; n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(cancelled, ['http://127.0.0.1:9/v1/videos/our-job']);
  assert.equal(movie.queue.state().oneOffs.length, 0);
});

test('Beholdd refuses unavailable video models and malformed completion metadata', async (t) => {
  let posted = false;
  const missing = harness(t, { spec: spec({ adapter: 'beholdd-video' }), fetch: (async (_url, init) => { posted ||= init?.method === 'POST'; return Response.json({ data: [] }); }) as typeof fetch });
  missing.queue.enqueue({ generatorId: 'test-video', prompt: 'A coast' });
  assert.match((await missing.settled()).jobs[0].error ?? '', /no available Wan/);
  assert.equal(posted, false);
  const malformed = harness(t, { spec: spec({ adapter: 'beholdd-video' }), fetch: (async (input) => String(input).endsWith('/videos/models')
    ? Response.json({ data: [{ id: 'test-model' }] }) : Response.json({ id: 'bad', status: 'completed', output: { width: -1 } })) as typeof fetch });
  malformed.queue.enqueue({ generatorId: 'test-video', prompt: 'A coast' });
  assert.match((await malformed.settled()).jobs[0].error ?? '', /invalid video output metadata/);
  assert.equal(malformed.queue.state().oneOffs.length, 0);
});

test('Beholdd uses saved connection credentials privately and redacts backend errors', async (t) => {
  const secret = 'fixture-private-beholdd-key';
  const movie = harness(t, { spec: spec({ adapter: 'beholdd-video' }),
    binding: binding({ sourceId: 'saved-beholdd' }),
    sourceCredential: (id) => { assert.equal(id, 'saved-beholdd'); return secret; },
    fetch: (async (input, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${secret}`);
      return String(input).endsWith('/videos/models')
        ? Response.json({ data: [{ id: 'test-model' }] })
        : Response.json({ error: { message: `Rejected ${secret}` } }, { status: 500 });
    }) as typeof fetch,
  });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'A coast' });
  const state = await movie.settled();
  assert.equal(state.jobs[0].state, 'failed');
  assert.ok(!state.jobs[0].error?.includes(secret));
  assert.ok(!readFileSync(join(movie.root, 'queue.json'), 'utf8').includes(secret));
});

test('Beholdd keeps the resolved endpoint and credential together during startup', async (t) => {
  const originalKey = 'fixture-original-key';
  const replacementKey = 'fixture-replacement-key';
  let key = originalKey;
  let reads = 0;
  const calls: string[] = [];
  const movie = harness(t, {
    spec: spec({ adapter: 'beholdd-video' }),
    binding: binding({ sourceId: 'saved-beholdd', endpoint: 'https://original.invalid/v1' }),
    sourceCredential: () => { reads++; return key; },
    prepareBeholdd: async () => {
      const active = movie.queue.activeBeholddSource();
      assert.deepEqual(active, { sourceId: 'saved-beholdd', endpoint: 'https://original.invalid/v1' });
      active!.endpoint = 'https://replacement.invalid/v1';
      assert.equal(movie.queue.activeBeholddSource()?.endpoint, 'https://original.invalid/v1', 'callers cannot mutate the captured server');
      key = replacementKey;
    },
    fetch: (async (input, init) => {
      const url = String(input);
      calls.push(url);
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${originalKey}`);
      if (url.endsWith('/videos/models')) return Response.json({ data: [{ id: 'test-model' }] });
      return Response.json({ error: { message: `Rejected ${originalKey}` } }, { status: 500 });
    }) as typeof fetch,
  });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'A coast' });
  const state = await movie.settled();
  assert.equal(reads, 1, 'startup cannot fetch a replacement credential for the previous endpoint');
  assert.deepEqual(calls, ['https://original.invalid/v1/videos/models', 'https://original.invalid/v1/videos']);
  assert.equal(state.jobs[0].state, 'failed');
  assert.equal(movie.queue.activeBeholddSource(), null);
  assert.ok(!state.jobs[0].error?.includes(originalKey));
  const saved = readFileSync(join(movie.root, 'queue.json'), 'utf8');
  assert.ok(!saved.includes(originalKey) && !saved.includes(replacementKey));
});

test('Beholdd cancels an abandoned remote job before starting the next render', async (t) => {
  const calls: string[] = [];
  let creates = 0;
  let cancellationFinished = false;
  const movie = harness(t, {
    spec: spec({ adapter: 'beholdd-video' }),
    binding: binding({ sourceId: 'saved-beholdd' }),
    fetch: (async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/videos/models')) return Response.json({ data: [{ id: 'test-model' }] });
      if (init?.method === 'DELETE') {
        assert.equal(url, 'http://127.0.0.1:9/v1/videos/our-first-job');
        assert.equal(init.signal?.aborted, false, 'cleanup has its own bounded signal');
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.deepEqual(movie.queue.activeBeholddSource(), { sourceId: 'saved-beholdd', endpoint: 'http://127.0.0.1:9/v1' }, 'engine retirement must still see cancellation cleanup');
        cancellationFinished = true;
        return Response.json({ status: 'cancelled' });
      }
      if (init?.method === 'POST') {
        if (++creates === 1) return Response.json({ id: 'our-first-job', status: 'in_progress' });
        assert.equal(cancellationFinished, true, 'the abandoned render must be cleaned up before advancing');
        return Response.json({ id: 'our-second-job', status: 'failed', error: { message: 'Server-declared failure' } });
      }
      throw new Error('Transient status request failure');
    }) as typeof fetch,
  });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'First coast' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'Second coast' });
  const state = await movie.settled();
  assert.ok(state.jobs.every((job) => job.state === 'failed'));
  assert.equal(state.oneOffs.length, 0);
  assert.equal(movie.queue.activeBeholddSource(), null);
  assert.deepEqual(calls.filter((call) => call.startsWith('DELETE')), ['DELETE http://127.0.0.1:9/v1/videos/our-first-job']);
  assert.ok(state.jobs.some((job) => job.error?.includes('Transient status request failure')));
});

test('explicit shutdown drains remote cancellation with a bounded wait and never submits queued work', async (t) => {
  let releaseCancellation!: () => void;
  const cancellation = new Promise<void>((resolve) => { releaseCancellation = resolve; });
  let deletes = 0;
  let creates = 0;
  let polled = false;
  const movie = harness(t, {
    spec: spec({ adapter: 'beholdd-video' }),
    binding: binding({ sourceId: 'saved-beholdd' }),
    fetch: (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/videos/models')) return Response.json({ data: [{ id: 'test-model' }] });
      if (init?.method === 'POST') { creates++; return Response.json({ id: 'our-job', status: 'queued' }); }
      if (init?.method === 'DELETE') {
        deletes++;
        assert.equal(url, 'http://127.0.0.1:9/v1/videos/our-job');
        await cancellation;
        return Response.json({ status: 'cancelled' });
      }
      polled = true;
      return Response.json({ status: 'in_progress' });
    }) as typeof fetch,
  });
  t.after(() => releaseCancellation());
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'First coast' });
  movie.queue.enqueue({ generatorId: 'test-video', prompt: 'Second coast' });
  for (let attempt = 0; !polled && attempt < 100; attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(polled, true);
  assert.equal(await movie.queue.stopAndDrain(10), false, 'a stalled remote cancellation cannot hold quit indefinitely');
  assert.equal(deletes, 1);
  assert.equal(movie.queue.busy(), true, 'the active cancellation still owns its cleanup');
  let drained = false;
  const completion = movie.queue.stopAndDrain(1_000).then((result) => { drained = true; return result; });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(drained, false, 'explicit quit waits until the cancellation response finishes');
  releaseCancellation();
  assert.equal(await completion, true);
  assert.equal(movie.queue.busy(), false);
  assert.equal(movie.queue.activeBeholddSource(), null);
  assert.equal(creates, 1, 'shutdown cannot submit the second render');
  assert.ok(movie.queue.state().jobs.every((job) => job.state === 'cancelled'));
  assert.equal(movie.queue.state().oneOffs.length, 0);
  assert.equal(await movie.queue.stopAndDrain(10), true, 'an already drained queue returns immediately');
});

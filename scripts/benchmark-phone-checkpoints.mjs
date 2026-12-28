import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { serialize } from 'node:v8';
import { build } from 'esbuild';

const fixtureRoot = process.env.ANTIMATTER_CHECKPOINT_BENCH_DIR ?? tmpdir();
const fixture = await mkdtemp(join(fixtureRoot, 'antimatter-phone-checkpoints-'));
const bundle = process.argv[2] ? resolve(process.argv[2]) : join(fixture, 'conversations.cjs');
const file = join(fixture, 'conversations.json');
const samplesPerCase = 32;

function summarize(samples) {
  const ordered = [...samples].sort((a, b) => a - b);
  const middle = ordered.length / 2;
  return {
    medianMs: Number(((ordered[middle - 1] + ordered[middle]) / 2).toFixed(2)),
    p95Ms: Number(ordered[Math.ceil(ordered.length * 0.95) - 1].toFixed(2)),
  };
}

try {
  if (!process.argv[2]) {
    await build({
      entryPoints: [resolve(import.meta.dirname, '../src/main/conversations.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: bundle,
      logLevel: 'warning',
    });
  }

  const { default: store } = await import(pathToFileURL(bundle));
  store.useStorePath(file);
  const threads = Array.from({ length: 25 }, (_, chat) => ({
    id: `chat-${chat}`,
    title: `Synthetic chat ${chat}`,
    projectId: 'inbox',
    createdAt: chat + 1,
    messages: Array.from({ length: 96 }, (_, message) => ({
      id: `message-${message}`,
      role: message % 2 === 0 ? 'user' : 'assistant',
      content: randomBytes(6144).toString('base64'),
      meta: { createdAt: message + 1 },
    })),
  }));
  const saved = store.save({ threads });
  const threadId = 'chat-0';
  const answerId = 'active-reply';
  const fixtureSize = (await stat(file)).size;
  let threadRevision = store.beginAssistantMessage(threadId, { id: answerId, createdAt: 100 },
    saved.threads.find((thread) => thread.id === threadId).revision).revision;
  let sequence = 0;
  const delta = 'z'.repeat(1024);
  const append = () => {
    threadRevision = store.appendAssistantDelta(threadId, answerId, delta, 101 + sequence++, threadRevision).revision;
  };
  for (let warmup = 0; warmup < 6; warmup++) append();
  async function measure() {
    const samples = [];
    for (let sample = 0; sample < samplesPerCase; sample++) {
      const started = performance.now();
      append();
      const elapsed = performance.now() - started;
      samples.push(elapsed);
      // A phone reply normally flushes on the 50 ms timer. Keep the wait outside the sample.
      await wait(Math.max(0, 50 - elapsed));
    }
    return samples;
  }
  const persistence = await measure();
  // Approximate the existing desktop notification's projection and serialization.
  const stop = store.subscribe((change) => {
    serialize({ change, stored: store.loadThread(threadId), partial: true });
  });
  const persistenceAndProjection = await measure();
  stop();

  store.useStorePath(file);
  const restored = store.loadThread(threadId).threads[0];
  assert.equal(restored.revision, threadRevision);
  assert.equal(restored.messages.at(-1).content, delta.repeat(sequence));
  console.log(JSON.stringify({
    fixtureMiB: Number((fixtureSize / (1024 * 1024)).toFixed(1)),
    samplesPerCase,
    persistence: summarize(persistence),
    persistenceAndProjection: summarize(persistenceAndProjection),
  }, null, 2));
} finally {
  await rm(fixture, { recursive: true, force: true });
}

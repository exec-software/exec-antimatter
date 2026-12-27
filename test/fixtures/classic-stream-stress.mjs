import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

const THREAD_ID = 'stream-stress';
const INPUT = 'typing stays responsive';

function exchange(threadId, index, size) {
  const at = 1_700_000_000_000 + index * 5000;
  const heading = `### Result ${index}\n\n`;
  const section = 'The synthetic worker returned **success**. This paragraph exercises [a link](https://example.invalid/), `status`, and the text layout.\n\n- First item\n- Second item\n\n';
  return [
    { id: `${threadId}-u-${index}`, role: 'user', content: `Check synthetic item ${index}.`, meta: { createdAt: at } },
    { id: `${threadId}-a-${index}`, role: 'assistant', content: heading + section.repeat(size), meta: { createdAt: at + 1, finishedAt: at + 2 } },
  ];
}

export function seedClassicStreamStress(store, providerId, modelId) {
  const makeThread = (id, exchanges, size) => ({
    id, title: `Synthetic chat ${id}`, projectId: '@ungrouped', createdAt: 1,
    providerId, modelId, messages: Array.from({ length: exchanges }, (_, index) => exchange(id, index, size)).flat(),
  });
  store.save({
    activeThreadId: THREAD_ID,
    threads: [
      makeThread(THREAD_ID, 60, 10),
      ...Array.from({ length: 54 }, (_, index) => makeThread(`archive-${index}`, 25, 48)),
    ],
    pinned: [],
    drafts: {},
  });
}

const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1] ?? 0;

/** Drive the original renderer and preload against a private checkpoint store and fake inference. */
export async function verifyClassicStreamStress({ window, run, waitFor, submit, requests, pending, channels, storedMessages }) {
  const output = Array.from({ length: 16 }, (_, n) => (
    `### Streaming section ${n}\n\n` +
    '| Item | Output | Status |\n| --- | --- | --- |\n' +
    Array.from({ length: 14 }, (_, row) => `| ${row} | Generated **paragraph** with \`preview\` | Ready |\n`).join('') +
    '\n```text\nstep completed\n```\n\n'
  )).join('');
  const chunks = output.match(/[^]{1,14}/g);
  const submittingAt = performance.now();
  await submit('Start the synthetic streaming run.');
  await waitFor('synthetic turn has started', () => pending.length === 1);
  const submitToDispatchMs = Math.round(performance.now() - submittingAt);
  const { requestId, threadId } = requests[0];
  assert.equal(threadId, THREAD_ID);
  const snapshotReads = () => channels.filter((channel) => channel === 'chat:remote-turns-get').length;
  const readsBefore = snapshotReads();

  await run(`(() => {
    const textarea = document.querySelector('textarea[aria-label="Message"]');
    textarea.focus();
    window.streamStress = { frames: [], taskMs: [], inputs: 0 };
    const sample = window.streamStress;
    let previous = performance.now();
    const frame = (now) => {
      sample.frames.push(now - previous);
      previous = now;
      sample.frame = requestAnimationFrame(frame);
    };
    sample.frame = requestAnimationFrame(frame);
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      sample.observer = new PerformanceObserver((list) => sample.taskMs.push(...list.getEntries().map((entry) => entry.duration)));
      sample.observer.observe({ type: 'longtask' });
    }
    textarea.addEventListener('input', () => sample.inputs++);
  })()`);

  const debug = window.webContents.debugger;
  debug.attach('1.3');
  const inputTimes = [];
  let sent = 0;
  const push = (async () => {
    while (sent < chunks.length) {
      for (let count = 0; count < 4 && sent < chunks.length; count++) {
        window.webContents.send('chat:stream-data', { id: requestId, content: chunks[sent++] });
      }
      await setTimeout(12);
    }
  })();
  try {
    await Promise.all([push, (async () => {
      for (const character of INPUT) {
        const started = performance.now();
        await debug.sendCommand('Input.insertText', { text: character });
        inputTimes.push(performance.now() - started);
        await setTimeout(45);
      }
    })()]);
    const drainedAt = performance.now();
    pending.shift()();
    const inputMetrics = {
      submitToDispatchMs, inputP95Ms: Math.round(percentile(inputTimes, 0.95)),
      inputMaxMs: Math.round(Math.max(...inputTimes)),
    };
    if (process.env.ANTIMATTER_STREAM_STRESS_BASELINE) {
      console.log('Baseline input timing:', JSON.stringify(inputMetrics));
    }
    await waitFor('complete durable reply and steer draft', async () => {
      const reply = storedMessages(threadId).at(-1);
      return reply?.content === output && !!reply.meta.finishedAt &&
        await run('document.querySelector(\'textarea[aria-label="Message"]\').value') === INPUT;
    }, 50_000);
    const timings = await run(`(() => {
      const sample = window.streamStress;
      cancelAnimationFrame(sample.frame);
      sample.observer?.disconnect();
      return { frames: sample.frames, taskMs: sample.taskMs, inputs: sample.inputs };
    })()`);
    const measurements = {
      chunks: chunks.length, replyBytes: output.length, inputEvents: timings.inputs,
      ...inputMetrics,
      frameP95Ms: Math.round(percentile(timings.frames, 0.95)), frameMaxMs: Math.round(Math.max(0, ...timings.frames)),
      longTasks: timings.taskMs.length,
      longestTaskMs: Math.round(Math.max(0, ...timings.taskMs)),
      drainAndCheckpointMs: Math.round(performance.now() - drainedAt),
      redundantRemoteTurnReads: snapshotReads() - readsBefore,
    };
    console.log('Classic stream stress:', JSON.stringify(measurements));
    assert.equal(timings.inputs, INPUT.length);
    assert.equal(storedMessages(threadId).at(-1).meta.chunks, chunks.length);
    if (!process.env.ANTIMATTER_STREAM_STRESS_BASELINE) {
      assert.equal(measurements.redundantRemoteTurnReads, 0, 'streaming must not poll remote ownership on render');
    }
    return measurements;
  } finally {
    debug.detach();
  }
}

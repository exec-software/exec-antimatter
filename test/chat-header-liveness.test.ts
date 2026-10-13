import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatHeader } from '../renderer/src/components/layout/ChatHeader';
import { IDLE_STATS } from '../renderer/src/lib/liveTurns';
import type { StreamStats } from '../renderer/src/types';

const NOW = 1_800_000;
const render = (patch: Partial<StreamStats> = {}) => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { matchMedia: () => ({ matches: true }) } });
  try {
    return renderToStaticMarkup(createElement(ChatHeader, {
      stats: { ...IDLE_STATS, phase: 'thinking', startedAt: NOW - 15 * 60_000, lastAliveAt: NOW - 1_000, ...patch },
      sessionStartedAt: NOW - 20 * 60_000, error: '', context: null, thread: null, source: null, viewMode: 'transcript', onChangeViewMode() {},
    }));
  } finally {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  }
};

test('a recent heartbeat after a long wait describes connectivity without claiming inference progress', (t) => {
  t.mock.method(Date, 'now', () => NOW);
  const html = render();
  assert.match(html, /role="status"[^>]*>Waiting for reply</);
  assert.match(html, />connected</);
  assert.match(html, /not how far prompt processing or generation has progressed/);
  assert.match(html, /No answer text has arrived yet/);
  assert.doesNotMatch(html, /Source working|>alive</);
  assert.doesNotMatch(html, /quiet /);
});

test('the header distinguishes connecting, quiet, explicit loading, agent waiting, and visible output', (t) => {
  t.mock.method(Date, 'now', () => NOW);
  const connecting = render({ lastAliveAt: 0 });
  assert.match(connecting, /role="status"[^>]*>Connecting</);
  assert.doesNotMatch(connecting, />connected</);
  const quiet = render({ lastAliveAt: NOW - 60_000 });
  assert.match(quiet, /role="status"[^>]*>Waiting</);
  assert.match(quiet, />quiet /);
  assert.doesNotMatch(quiet, />connected</);
  assert.match(render({ aliveNote: { label: 'Loading model', seconds: 70 } }), /role="status"[^>]*>Loading model</);
  assert.match(render({ waitingSince: NOW - 30_000 }), /role="status"[^>]*>Waiting on agents</);
  const streaming = render({ phase: 'streaming', firstTokenAt: NOW - 5_000, lastTokenAt: NOW, chunks: 10, chars: 40 });
  assert.match(streaming, /role="status"[^>]*>Working</);
  assert.doesNotMatch(streaming, />connected<|Waiting for reply/);
  const done = render({ phase: 'done', finishedAt: NOW });
  assert.match(done, /role="status"[^>]*>Done</);
  assert.doesNotMatch(done, />connected</);
});

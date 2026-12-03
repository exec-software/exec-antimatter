import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { INFERENCE_PLAYGROUND_RUN, INFERENCE_PLAYGROUND_STOP } from '../src/api/inferencePlayground';
import { registerInferencePlaygroundIpc } from '../src/main/inferencePlaygroundIpc';

test('playground IPC reserves one run and only its owner can stop it', async (t) => {
  const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>();
  const ipc: Pick<IpcMain, 'handle'> = { handle: (channel, handler) => { handlers.set(channel, handler); } };
  const owner = new EventEmitter();
  const other = new EventEmitter();
  const event = (sender: EventEmitter) => ({ sender } as unknown as IpcMainInvokeEvent);
  registerInferencePlaygroundIpc(ipc, {
    requireSender: (request) => {
      if (request.sender !== event(owner).sender && request.sender !== event(other).sender) throw new Error('Untrusted frame');
    },
    requireReady: () => {},
    resolveSource: (id) => id === 'local' ? {
      id, apiKey: '', baseUrl: 'http://127.0.0.1:7000/v1', name: 'Local',
      models: [{ id: 'demo', name: 'Demo' }], supportsStreaming: true,
    } : undefined,
  });
  t.mock.method(globalThis, 'fetch', async (_target: unknown, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
  const run = handlers.get(INFERENCE_PLAYGROUND_RUN)!;
  const stop = handlers.get(INFERENCE_PLAYGROUND_STOP)!;
  const request = { providerId: 'local', modelId: 'demo', prompt: 'Demo', maxTokens: 8 };
  await assert.rejects(run(event(new EventEmitter()), 'bad-frame', request), /Untrusted frame/);
  const first = run(event(owner), 'first', request);
  await assert.rejects(run(event(other), 'second', request), /already active/);
  assert.equal(stop(event(other), 'first'), false);
  assert.equal(stop(event(owner), 'different'), false);
  assert.equal(stop(event(owner), 'first'), true);
  await assert.rejects(first, /canceled/);

  const next = run(event(other), 'next', request);
  other.emit('destroyed');
  await assert.rejects(next, /canceled/);
  assert.equal(other.listenerCount('destroyed'), 0);
});

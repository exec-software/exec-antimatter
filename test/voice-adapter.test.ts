import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceAdapter } from '../renderer/src/lib/voiceAdapter';
import type { VoiceState } from '../src/api/voice';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
const state = (id: string): VoiceState => ({ sessionId: id, threadId: 'thread', active: true,
  phase: 'starting', muted: false, speaking: false, error: null });

test('renderer adapter binds one conversation and rejects late transcription after stop', async () => {
  const pending = deferred<string>();
  const ended: string[] = [];
  const api = {
    begin: async (thread: string) => { assert.equal(thread, 'thread'); return state('session-a'); },
    end: async (id: string) => { ended.push(id); },
    transcribe: async (id: string, request: string) => { assert.equal(id, 'session-a'); assert.ok(request); return pending.promise; },
    cancel: async () => {},
  } as unknown as Window['electronAPI']['voice'];
  const adapter = createVoiceAdapter('thread', api);
  const signal = new AbortController().signal;
  await adapter.begin!(signal);
  const response = adapter.transcribe({ wavBase64: 'YQ==', sampleRate: 16000 }, signal);
  const rejected = assert.rejects(response, /cancelled/);
  await adapter.end!(); pending.resolve('Must not enter another chat'); await rejected;
  assert.equal(adapter.sessionId(), null); assert.deepEqual(ended, ['session-a']);
});

test('renderer adapter closes a main-process session that finishes starting after stop', async () => {
  const pending = deferred<VoiceState>(); const ended: string[] = [];
  const adapter = createVoiceAdapter('thread', {
    begin: () => pending.promise, end: async (id: string) => { ended.push(id); },
  } as unknown as Window['electronAPI']['voice']);
  const start = adapter.begin!(new AbortController().signal);
  const rejected = assert.rejects(start, /cancelled/);
  await adapter.end!(); pending.resolve(state('late-session')); await rejected;
  assert.equal(adapter.sessionId(), null); assert.deepEqual(ended, ['late-session']);
});

test('playback interruption cancels only its speech request, never chat execution or session', async () => {
  const pending = deferred<{ audioBase64: string; mimeType: string }>();
  const cancelled: string[] = []; let ended = 0;
  const adapter = createVoiceAdapter('thread', {
    begin: async () => state('session-a'), end: async () => { ended += 1; },
    synthesize: async () => pending.promise,
    cancel: async (id: string, request: string) => { assert.equal(id, 'session-a'); cancelled.push(request); },
  } as unknown as Window['electronAPI']['voice']);
  await adapter.begin!(new AbortController().signal);
  const abort = new AbortController();
  const response = adapter.synthesize!('Tests passed', abort.signal);
  const rejected = assert.rejects(response, /cancelled/);
  abort.abort(); pending.resolve({ audioBase64: 'YQ==', mimeType: 'audio/wav' }); await rejected;
  assert.equal(cancelled.length, 1); assert.equal(ended, 0); assert.equal(adapter.sessionId(), 'session-a');
});

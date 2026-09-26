import type { VoiceAdapter } from '../voice/types';

type VoiceBridge = Window['electronAPI']['voice'];

/** Main owns credentials and authorization; this adapter owns one explicitly started mic. */
export function createVoiceAdapter(threadId: string, api: VoiceBridge): VoiceAdapter & { sessionId(): string | null } {
  let id: string | null = null;
  let generation = 0;
  const request = async <T>(signal: AbortSignal, work: (session: string, request: string) => Promise<T>): Promise<T> => {
    const session = id;
    if (!session || signal.aborted) throw new Error('Voice session ended.');
    const requestId = crypto.randomUUID();
    const cancel = () => { void api.cancel(session, requestId).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await work(session, requestId);
      if (signal.aborted || session !== id) throw new Error('Voice request cancelled.');
      return result;
    } finally { signal.removeEventListener('abort', cancel); }
  };
  return {
    sessionId: () => id,
    async begin(signal) {
      const version = ++generation;
      const state = await api.begin(threadId);
      if (signal.aborted || version !== generation) {
        if (state.sessionId) await api.end(state.sessionId);
        throw new Error('Voice start cancelled.');
      }
      id = state.sessionId;
      if (!id) throw new Error('Voice session could not start.');
    },
    async end() {
      ++generation;
      const previous = id;
      id = null;
      if (previous) await api.end(previous);
    },
    transcribe: (audio, signal) => request(signal, (session, requestId) => api.transcribe(session, requestId, audio)),
    synthesize: (text, signal) => request(signal, (session, requestId) => api.synthesize(session, requestId, text)),
  };
}

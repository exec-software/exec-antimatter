import { bytesToBase64, encodeMonoWav, PcmSegmenter, resampleMono } from './pcm';
import type { VoiceAdapter, VoiceAudioBackend, VoiceMode, VoiceState, VoiceMicrophone } from './types';

interface Options {
  adapter: VoiceAdapter;
  audio: VoiceAudioBackend;
  onTranscript(text: string, utteranceId: string): boolean | Promise<boolean>;
  onRetireTranscript?(text: string): void;
}
interface Session {
  id: number;
  abort: AbortController;
  microphone: VoiceMicrophone | null;
  began: boolean;
  ended: boolean;
  adapter: VoiceAdapter;
}
interface Utterance { id: string; wavBase64: string; sampleRate: 16000 }
const MAX_QUEUE = 3;
const EMPTY_STATE: VoiceState = {
  active: false, phase: 'off', mode: 'auto', muted: false, speaking: false, recording: false,
  agentWorking: false, pendingUtterances: 0, level: 0, levels: Array(24).fill(0), error: null,
  failedUtterance: false, recoveredTranscript: null,
};

export function voiceError(error: unknown): string {
  const named = error as { name?: string; message?: string };
  if (named?.name === 'NotAllowedError' || named?.name === 'PermissionDeniedError') return 'Microphone access was denied. Allow microphone access for Antimatter in system settings, then try Start again.';
  if (named?.name === 'NotFoundError' || named?.name === 'DevicesNotFoundError') return 'No microphone was found. Connect or select a microphone, then try Start again.';
  if (named?.name === 'NotReadableError' || named?.name === 'TrackStartError') return 'The microphone is busy or unavailable. Close other recording apps or check the device, then try again.';
  if (named?.name === 'AbortError') return 'Voice was interrupted. Try again when you are ready.';
  const message = (named?.message || String(error)).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  if (/microphone|audio processor/i.test(message)) return message.slice(0, 500);
  if (/offline|network|failed to fetch|ECONN|ENOTFOUND|connect|timed? ?out/i.test(message)) return 'The speech service is unavailable. Check the local service or connection, then retry the saved utterance.';
  return message.slice(0, 500) || 'Voice could not continue. Stop and start again.';
}

/** Owns one explicit, bounded voice session. It never sends chat messages or grants approvals. */
export class VoiceController {
  private state: VoiceState = { ...EMPTY_STATE, levels: [...EMPTY_STATE.levels] };
  private listeners = new Set<() => void>();
  private session: Session | null = null;
  private serial = 0;
  private lifecycle: Promise<void> = Promise.resolve();
  private starting = false;
  private queue: Utterance[] = [];
  private failed: Utterance | null = null;
  private processing: Session | null = null;
  private retrying = false;
  private recoveredId: string | null = null;
  private retiredIds = new Set<string>();
  private speech: Array<{ text: string; id: string }> = [];
  private speechIds = new Set<string>();
  private speechAbort: AbortController | null = null;
  private speakingSession: Session | null = null;
  private lastLevelUpdate = -Infinity;
  private segmenter: PcmSegmenter;

  constructor(private readonly options: Options) {
    this.segmenter = new PcmSegmenter({
      onSpeechStart: () => this.update({ recording: true }),
      onSpeechEnd: () => {
        this.update({ recording: false });
        queueMicrotask(() => { if (this.session) void this.drainSpeech(this.session); });
      },
      onUtterance: (samples, rate) => {
        if (!this.session || !this.state.active || this.state.muted) return;
        try {
          const wavBase64 = bytesToBase64(encodeMonoWav(resampleMono(samples, rate)));
          this.queue.push({ id: crypto.randomUUID(), wavBase64, sampleRate: 16000 });
          const pending = this.queue.length + (this.processing === this.session ? 1 : 0);
          this.update({ pendingUtterances: pending });
          if (pending >= MAX_QUEUE) {
            this.setMuted(true);
            this.update({ error: 'The microphone is paused while transcription catches up. Your queued utterances are retained; unmute when ready.' });
          }
          void this.drain(this.session);
        } catch (error) { this.setMuted(true); this.update({ error: voiceError(error) }); }
      },
    });
  }

  getState = (): VoiceState => this.state;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private current(session: Session): boolean { return this.session === session && !session.abort.signal.aborted; }

  private update(patch: Partial<VoiceState> = {}): void {
    const next = { ...this.state, ...patch };
    next.phase = !next.active ? (next.error ? 'error' : 'off') : this.starting ? 'starting'
      : next.speaking ? 'speaking' : next.failedUtterance || next.recoveredTranscript ? 'error'
        : next.recording ? 'recording' : this.processing === this.session || this.retrying ? 'transcribing'
          : next.muted ? 'muted' : next.agentWorking ? 'working' : 'listening';
    this.state = next; for (const listener of this.listeners) listener();
  }

  private level(level: number): void {
    const now = performance.now();
    if (now - this.lastLevelUpdate < 100) return;
    this.lastLevelUpdate = now;
    const normalized = Math.max(0, Math.min(1, level * 6));
    this.update({ level: normalized, levels: [...this.state.levels.slice(1), normalized] });
  }

  setAgentWorking(working: boolean): void { this.update({ agentWorking: working }); }

  private retireWords(text: string, id: string): void {
    if (!this.options.onRetireTranscript || this.retiredIds.has(id)) return;
    this.options.onRetireTranscript(text);
    this.retiredIds.add(id);
    if (this.retiredIds.size > 128) this.retiredIds.delete(this.retiredIds.values().next().value!);
  }

  /** Thread/unmount boundary: keep unsent recognized words in the owning thread's draft. */
  retire = (): void => {
    try {
      // A pending retry owns these words until its receipt resolves. Do not also draft
      // a transcript that may already have been accepted by the original thread.
      if (!this.retrying && this.state.recoveredTranscript && this.recoveredId) this.retireWords(this.state.recoveredTranscript, this.recoveredId);
    } finally { this.stop(); }
  };

  start = (): Promise<void> => {
    if (this.state.active) return this.lifecycle;
    if (this.state.recoveredTranscript) {
      this.update({ error: 'Copy or keep the saved transcript as a draft, then dismiss it before starting a new voice session.' });
      return Promise.resolve();
    }
    const session: Session = { id: ++this.serial, abort: new AbortController(), microphone: null, began: false, ended: false, adapter: this.options.adapter };
    this.session = session; this.starting = true;
    this.queue = []; this.failed = null; this.segmenter.reset(); this.segmenter.mode = this.state.mode;
    this.speechIds.clear();
    this.update({ active: true, muted: false, error: null, failedUtterance: false, recoveredTranscript: null, pendingUtterances: 0 });
    // Called in the Start handler, before any network/IPC await. This acquires no microphone.
    let unlock: Promise<void>;
    try { unlock = this.options.audio.unlock?.() ?? Promise.resolve(); }
    catch (error) { unlock = Promise.reject(error); }
    // Keep rejection handled while any older session finishes its teardown.
    const unlocked = unlock.then(() => null, (error: unknown) => error);
    this.lifecycle = this.lifecycle.catch(() => undefined).then(async () => {
      if (!this.current(session)) return;
      try {
        const unlockError = await unlocked;
        if (unlockError) throw unlockError;
        if (!this.current(session)) return;
        session.began = true;
        await session.adapter.begin?.(session.abort.signal);
        if (!this.current(session)) return;
        const microphone = await this.options.audio.capture((samples, rate) => {
          if (!this.current(session) || this.state.muted || this.state.speaking) return;
          this.level(this.segmenter.feed(samples, rate));
        }, (error) => {
          if (!this.current(session)) return;
          this.stop(); this.update({ error: voiceError(error) });
        });
        session.microphone = microphone;
        if (!this.current(session)) { microphone.stop(); return; }
        this.starting = false;
        microphone.setMuted(this.state.muted);
        this.update();
      } catch (error) {
        if (this.current(session)) {
          this.session = null; session.abort.abort(); this.starting = false;
          this.update({ active: false, error: voiceError(error), recording: false, level: 0 });
        }
      } finally {
        if (!this.current(session)) await this.closeSession(session);
      }
    });
    return this.lifecycle;
  };

  private async closeSession(session: Session): Promise<void> {
    session.microphone?.stop(); session.microphone = null;
    if (session.ended) return; session.ended = true;
    if (session.began) { try { await session.adapter.end?.(); } catch { /* Local capture must still close. */ } }
    await this.options.audio.close();
  }

  stop = (): void => {
    const session = this.session; this.session = null; this.starting = false;
    session?.abort.abort(); session?.microphone?.stop();
    this.interruptPlayback(); this.segmenter.reset(); this.queue = []; this.failed = null;
    this.update({ active: false, muted: false, recording: false, pendingUtterances: 0, failedUtterance: false, level: 0, levels: Array(24).fill(0) });
    this.lifecycle = this.lifecycle.catch(() => undefined).then(async () => {
      if (session) await this.closeSession(session);
      else if (!this.session) await this.options.audio.close();
    }).catch(() => undefined);
  };

  setMuted = (muted: boolean): void => {
    if (!this.state.active) return;
    if (!muted && (this.state.failedUtterance || this.state.recoveredTranscript)) {
      this.update({ error: 'Retry or dismiss the saved utterance before unmuting.' }); return;
    }
    if (!muted && this.state.pendingUtterances >= MAX_QUEUE) return;
    this.segmenter.reset(); this.segmenter.mode = this.state.mode;
    this.session?.microphone?.setMuted(muted || this.state.speaking);
    this.update({ muted, recording: false, level: 0, ...(muted ? {} : { error: null }) });
  };

  setMode = (mode: VoiceMode): void => {
    if (mode !== 'auto' && mode !== 'push-to-talk') return;
    this.segmenter.finish(); this.segmenter.reset(); this.segmenter.mode = mode;
    this.update({ mode, recording: false });
  };

  beginPushToTalk = (): void => {
    if (!this.state.active || this.starting || this.state.failedUtterance || this.state.recoveredTranscript) return;
    this.interruptPlayback();
    if (this.state.muted) this.setMuted(false);
    if (this.state.muted) return;
    this.segmenter.beginPushToTalk();
  };
  endPushToTalk = (): void => { this.segmenter.endPushToTalk(); };

  private async drain(session: Session): Promise<void> {
    if (this.processing || !this.current(session) || this.failed || this.state.recoveredTranscript) return;
    this.processing = session; this.update();
    try {
      while (this.current(session) && this.queue.length && !this.failed && !this.state.recoveredTranscript) {
        const utterance = this.queue.shift()!;
        this.update({ pendingUtterances: this.queue.length + 1 });
        try {
          const text = (await session.adapter.transcribe({ wavBase64: utterance.wavBase64, sampleRate: utterance.sampleRate }, session.abort.signal)).trim();
          if (!this.current(session)) return;
          if (text.length > 16_000) throw new Error('The speech service returned an oversized transcript. Retry using a shorter utterance.');
          if (text) {
            let accepted = false;
            try { accepted = await this.options.onTranscript(text, utterance.id); }
            catch { /* Keep the recognized words instead of silently losing them. */ }
            if (!this.current(session)) {
              if (!accepted) this.retireWords(text, utterance.id);
              return;
            }
            if (!accepted) {
              this.setMuted(true);
              this.recoveredId = utterance.id;
              this.update({ recoveredTranscript: text, error: 'Your words were transcribed but could not be sent. Retry, copy them, or keep them as a draft.' });
            }
          }
        } catch (error) {
          if (!this.current(session)) return;
          this.failed = utterance; this.setMuted(true);
          this.update({ failedUtterance: true, error: voiceError(error) });
        }
        if (this.current(session)) this.update({ pendingUtterances: this.queue.length + (this.failed ? 1 : 0) });
      }
    } finally {
      if (this.processing === session) this.processing = null;
      const active = this.session;
      if (active && this.current(active)) {
        this.update();
        if (this.queue.length && !this.failed && !this.state.recoveredTranscript) void this.drain(active);
        else void this.drainSpeech(active);
      }
    }
  }

  retryFailedUtterance = (): void => {
    if (!this.session || !this.failed || this.processing === this.session) return;
    this.queue.unshift(this.failed); this.failed = null;
    this.update({ failedUtterance: false, error: null }); void this.drain(this.session);
  };

  retryTranscript = async (): Promise<void> => {
    const text = this.state.recoveredTranscript;
    const id = this.recoveredId;
    const session = this.session;
    if (!text || !id || !session || this.retrying) return;
    this.retrying = true; this.update({ error: null });
    try {
      if (await this.options.onTranscript(text, id)) {
        if (this.recoveredId === id) { this.recoveredId = null; this.update({ recoveredTranscript: null }); }
      } else if (this.current(session)) this.update({ error: 'The transcript still could not be sent. It is retained below.' });
      else this.retireWords(text, id);
    } catch (error) {
      if (this.current(session)) this.update({ error: voiceError(error) });
      else this.retireWords(text, id);
    }
    finally { this.retrying = false; if (this.current(session)) { this.update(); void this.drain(session); } }
  };

  discardTranscript = (): void => {
    this.recoveredId = null;
    this.update({ recoveredTranscript: null, error: null });
    if (this.session) void this.drain(this.session);
  };
  clearError = (): void => { this.update({ error: null }); };

  speak = (value: string, id?: string): void => {
    const session = this.session;
    const text = value.trim();
    if (!session || !this.current(session) || !text || this.starting) return;
    if (!session.adapter.synthesize) { this.update({ error: 'Speech output is not configured. You can still speak and read the response in chat.' }); return; }
    if (text.length > 2000) { this.update({ error: 'This spoken response is too long. Read the full response in chat.' }); return; }
    const key = id ?? `speech-${++this.serial}`;
    if (this.speechIds.has(key)) return;
    if (this.speech.length >= 4) { this.update({ error: 'Voice narration is behind. Additional speech was skipped; all responses remain in chat.' }); return; }
    this.speechIds.add(key);
    if (this.speechIds.size > 128) this.speechIds.delete(this.speechIds.values().next().value!);
    this.speech.push({ text, id: key }); void this.drainSpeech(session);
  };

  private async drainSpeech(session: Session): Promise<void> {
    if (this.speakingSession || !this.current(session) || this.processing === session || this.state.recording || this.state.failedUtterance || this.state.recoveredTranscript) return;
    this.speakingSession = session;
    try {
      while (this.current(session) && this.speech.length && !this.state.recording && this.processing !== session) {
        const item = this.speech.shift()!;
        const abort = new AbortController(); this.speechAbort = abort;
        const cancel = () => abort.abort(); session.abort.signal.addEventListener('abort', cancel, { once: true });
        // Safe half-duplex: stop hardware-track delivery while output plays. Barge-in is the
        // explicit Interrupt/hold-to-talk gesture, never the assistant hearing its own reply.
        this.segmenter.reset(); this.segmenter.mode = this.state.mode;
        session.microphone?.setMuted(true); this.update({ speaking: true, recording: false });
        try {
          const audio = await session.adapter.synthesize!(item.text, abort.signal);
          if (this.current(session) && !abort.signal.aborted) await this.options.audio.play(audio, abort.signal, (level) => { if (this.current(session) && !abort.signal.aborted) this.level(level); });
        } catch (error) {
          if (this.current(session) && !abort.signal.aborted) this.update({ error: `Speech playback failed. ${voiceError(error)} The response is still in chat.` });
        } finally {
          session.abort.signal.removeEventListener('abort', cancel);
          if (this.speechAbort === abort) this.speechAbort = null;
          if (this.current(session)) { session.microphone?.setMuted(this.state.muted); this.update({ speaking: false, level: 0 }); }
        }
      }
    } finally {
      if (this.speakingSession === session) this.speakingSession = null;
      if (this.session && this.session !== session) void this.drainSpeech(this.session);
    }
  }

  interruptPlayback = (): void => {
    this.speech = []; this.speechAbort?.abort(); this.options.audio.stopPlayback();
    this.session?.microphone?.setMuted(this.state.muted);
    this.update({ speaking: false, level: 0 });
  };
}

/** Test-only bridge: no preload, audio devices, network, or real application state. */
import type { VoiceCommand, VoiceState } from '../../src/api/voice';

type State = { kind: 'atom' | 'robot' | 'cat'; running: number; approvals: number;
  voice?: Pick<VoiceState, 'active' | 'phase' | 'muted' | 'speaking'> };
let state: State = { kind: 'atom', running: 0, approvals: 0,
  voice: { active: false, phase: 'idle', muted: false, speaking: false } };
let listener: (next: State) => void = () => {};
let resolveCommand: (() => void) | undefined;
let rejectCommand: (() => void) | undefined;
const actions: string[] = [];
Object.assign(window, {
  desktopAvatar: {
    get: async () => structuredClone(state),
    openApp: async () => { actions.push('openApp'); },
    menu: async () => { actions.push('menu'); },
    onState: (next: (value: State) => void) => { listener = next; return () => {}; },
    voiceControl: (command: VoiceCommand) => new Promise<State>((resolve, reject) => {
      actions.push(command);
      resolveCommand = () => {
        if (state.voice && command === 'toggleMute') state.voice.muted = !state.voice.muted;
        if (state.voice && command === 'interrupt') { state.voice.speaking = false; state.voice.phase = 'listening'; }
        if (state.voice && command === 'stop') state.voice = { active: false, phase: 'idle', muted: false, speaking: false };
        resolve(structuredClone(state));
      };
      rejectCommand = () => reject(new Error('Fixture command failed'));
    }),
  },
  avatarSmoke: {
    actions,
    emit: (next?: State) => { if (next) state = structuredClone(next); listener(structuredClone(state)); },
    resolve: () => resolveCommand?.(),
    reject: () => rejectCommand?.(),
  },
});
await import('../../renderer/src/avatar');

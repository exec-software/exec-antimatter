import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import { INFERENCE_PLAYGROUND_RUN, INFERENCE_PLAYGROUND_STOP } from '../api/inferencePlayground';
import type { ProviderConfig } from '../api/types';
import { runInferencePlayground } from './inferencePlayground';

interface Dependencies {
  requireSender(event: IpcMainInvokeEvent): void;
  requireReady(): void;
  resolveSource(id: string): ProviderConfig | undefined;
}

export function registerInferencePlaygroundIpc(ipc: Pick<IpcMain, 'handle'>, deps: Dependencies): void {
  let active: { id: string; owner: WebContents; controller: AbortController } | undefined;

  ipc.handle(INFERENCE_PLAYGROUND_RUN, async (event, id: unknown, request: unknown) => {
    deps.requireSender(event);
    deps.requireReady();
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      throw new Error('Invalid playground run ID.');
    }
    if (active) throw new Error('A playground run is already active.');

    const run = { id, owner: event.sender, controller: new AbortController() };
    const abort = () => run.controller.abort();
    active = run;
    run.owner.once('destroyed', abort);
    run.owner.once('render-process-gone', abort);
    try {
      return await runInferencePlayground(request, { resolveSource: deps.resolveSource }, run.controller.signal);
    } finally {
      run.owner.removeListener('destroyed', abort);
      run.owner.removeListener('render-process-gone', abort);
      active = undefined;
    }
  });

  ipc.handle(INFERENCE_PLAYGROUND_STOP, (event, id: unknown) => {
    deps.requireSender(event);
    if (!active || active.id !== id || active.owner !== event.sender) return false;
    active.controller.abort();
    return true;
  });
}

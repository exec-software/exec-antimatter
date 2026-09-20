import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { REMOTE_IPC } from '../../api/remoteIpc';
import type { RemoteWorkspaceHost } from './host';

export interface RemoteIpcDependencies {
  host(): RemoteWorkspaceHost;
  isAllowedSender(event: IpcMainInvokeEvent): boolean;
  writeClipboard(value: string): void;
}

/** Registers the complete desktop Remote control surface as one tested unit. */
export function registerRemoteIpcHandlers(
  ipc: Pick<IpcMain, 'handle'>,
  dependencies: RemoteIpcDependencies
): void {
  const authorize = (event: IpcMainInvokeEvent): RemoteWorkspaceHost => {
    if (!dependencies.isAllowedSender(event)) {
      throw new Error('Remote settings are only available from the main Antimatter window.');
    }
    return dependencies.host();
  };

  ipc.handle(REMOTE_IPC.state, (event) => authorize(event).state());
  ipc.handle(
    REMOTE_IPC.configure,
    (event, patch: Parameters<RemoteWorkspaceHost['configure']>[0]) => authorize(event).configure(patch)
  );
  ipc.handle(REMOTE_IPC.createPairingOffer, (event) => authorize(event).createPairingOffer());
  ipc.handle(REMOTE_IPC.copyPairingCode, (event, offerId: string) => {
    const code = authorize(event).pairingCode(offerId);
    if (!code) return false;
    dependencies.writeClipboard(code);
    return true;
  });
  ipc.handle(REMOTE_IPC.revokeDevice, (event, deviceId: string) => authorize(event).revokeDevice(deviceId));
}

import assert from 'node:assert/strict';
import test from 'node:test';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { REMOTE_IPC, REMOTE_IPC_CHANNELS } from '../src/api/remoteIpc';
import type { RemoteWorkspaceHost } from '../src/main/remote/host';
import { registerRemoteIpcHandlers } from '../src/main/remote/ipc';

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

test('registers and forwards the complete Remote IPC contract', async () => {
  const handlers = new Map<string, Handler>();
  const calls: Array<[string, unknown]> = [];
  const allowedSender = {};
  const state = { enabled: false };
  const configured = { enabled: true };
  const revoked = { enabled: true, devices: [] };
  const host = {
    state: () => state,
    configure: async (patch: unknown) => {
      calls.push(['configure', patch]);
      return configured;
    },
    createPairingOffer: async () => ({ id: 'offer', endpoint: 'https://host.test:43128', expiresAt: 42 }),
    pairingCode: (offerId: string) => offerId === 'offer' ? 'private-code' : null,
    revokeDevice: (deviceId: string) => {
      calls.push(['revoke', deviceId]);
      return revoked;
    },
  } as unknown as RemoteWorkspaceHost;
  const clipboard: string[] = [];
  const ipc = {
    handle(channel: string, handler: Handler) {
      assert.equal(handlers.has(channel), false, `duplicate handler for ${channel}`);
      handlers.set(channel, handler);
    },
  } as unknown as Pick<IpcMain, 'handle'>;

  registerRemoteIpcHandlers(ipc, {
    host: () => host,
    isAllowedSender: (event) => event.sender === allowedSender,
    writeClipboard: (value) => clipboard.push(value),
  });

  assert.deepEqual([...handlers.keys()].sort(), [...REMOTE_IPC_CHANNELS].sort());
  const event = { sender: allowedSender } as IpcMainInvokeEvent;
  assert.equal(handlers.get(REMOTE_IPC.state)?.(event), state);
  assert.equal(await handlers.get(REMOTE_IPC.configure)?.(event, { enabled: true }), configured);
  assert.deepEqual(await handlers.get(REMOTE_IPC.createPairingOffer)?.(event), {
    id: 'offer',
    endpoint: 'https://host.test:43128',
    expiresAt: 42,
  });
  assert.equal(handlers.get(REMOTE_IPC.copyPairingCode)?.(event, 'offer'), true);
  assert.equal(handlers.get(REMOTE_IPC.copyPairingCode)?.(event, 'expired'), false);
  assert.equal(handlers.get(REMOTE_IPC.revokeDevice)?.(event, 'phone'), revoked);
  assert.deepEqual(calls, [['configure', { enabled: true }], ['revoke', 'phone']]);
  assert.deepEqual(clipboard, ['private-code']);
});

test('rejects Remote IPC from any window except the main Antimatter renderer', () => {
  const handlers = new Map<string, Handler>();
  const ipc = {
    handle(channel: string, handler: Handler) {
      handlers.set(channel, handler);
    },
  } as unknown as Pick<IpcMain, 'handle'>;
  registerRemoteIpcHandlers(ipc, {
    host: () => ({ state: () => ({}) }) as unknown as RemoteWorkspaceHost,
    isAllowedSender: () => false,
    writeClipboard: () => assert.fail('foreign renderers must not reach the clipboard'),
  });

  assert.throws(
    () => handlers.get(REMOTE_IPC.state)?.({ sender: {} } as IpcMainInvokeEvent),
    /only available from the main Antimatter window/
  );
});

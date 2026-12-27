# ADR 0005 — Atoma uses one conversation host

- **Status:** accepted and implemented for Linux host mode and the release default.
- **Date:** 2026-12-27
- **Supersedes:** none.

## Context

Antimatter’s workbench dock can already surface the active conversation. Remote
Workspaces can continue the same conversation from a paired device, but the host
starts the desktop window and tray unconditionally. The node agent can report
inventory and control registered inference engines. Those engine permissions
serve a different audience from chat, tool approvals, and scheduled tasks.

## Decision

Ship a public Atoma working style for fresh profiles. Keep the existing
personalization and host prompt behavior for saved profiles. The paired
bootstrap advertises the assistant’s display name. Working instructions stay
with the host and its configured inference source.

Run the existing host runtime with `--atoma-host` for an always-on deployment.
This mode uses the ordinary Antimatter profile and single-instance lock. It
requires an enabled Remote Workspace listener and secure keyring. It skips
desktop presentation and self-relaunching desktop updates. The process still
owns the normal scheduler, conversation store, scoped host controls, and
existing provider routing.

## Tradeoffs

One node owns the conversation IDs, revision checks, task queue, and paired
identity. Inference can use other nodes through configured model endpoints.
Operating a service requires the appropriate user session and keyring on the
chosen node. Cluster failover would require ownership transfer for the store,
scheduler, device trust, and endpoint.

The paired Android app can already resume host chats. Its dedicated Atoma
presentation, proactive delivery into a shared conversation, and migration of
the editor’s standalone transcript are separate work.

## Verification

Run `npm test` for release defaults, legacy profile preservation, host argument
handling, and Remote Workspace behavior. After `npm run bundle`, run
`node scripts/smoke-atoma-host.mjs` for the window-free Electron startup,
paired HTTPS bootstrap, and a streamed reply saved to the original chat. The
smoke uses an isolated Linux profile and checks profile preservation and
SIGTERM shutdown. See [Atoma Host](../atoma-host.md) for service setup.

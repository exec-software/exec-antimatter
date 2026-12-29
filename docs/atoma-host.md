# Atoma Host

Atoma is Antimatter’s default assistant for new installs. Desktop chat, workbench
chat, and phone-started replies use the assistant profile on the conversation host.
You can customize its name and working style under **Settings → Your assistant**.

## Keep a node available

On Linux, `antimatter --ozone-platform=headless --atoma-host` runs the existing
conversation host, Remote Workspace listener, and task scheduler without a desktop window or tray. It uses
the normal profile for the account that runs it, including its model sources,
workspace grants, paired devices, and chat history.

1. Open Antimatter on the host account. In **Settings → Devices**, enable
   **Remote Workspaces**, select a reachable LAN or VPN address, and pair your
   device. Confirm the workspaces and model sources you intend to use.
2. Quit Antimatter from its tray icon. Run the host command above from that same
   account. A ready message appears once Remote Workspaces and the scheduler
   have started. Existing Android clients can open the paired workspace and
   resume a conversation by its original ID.
3. To keep it running under the Linux user service manager, copy
   [atoma-host.service](atoma-host.service) to
   `~/.config/systemd/user/antimatter-atoma.service`. Its executable is the
   standard installer’s `~/.local/bin/antimatter`. Adjust `ExecStart` if your
   installation uses a different path.

```sh
systemctl --user daemon-reload
systemctl --user enable --now antimatter-atoma.service
journalctl --user -u antimatter-atoma.service -f
```

The service needs access to the same secure keyring that protects the host’s TLS
identity and device credentials. Availability before login or after logout
depends on the user service manager and keyring on that host. To change settings
using the desktop app, stop the service first, then reopen Antimatter normally.

## Use a cluster for inference

Choose one node to own Atoma’s chats, approvals, and scheduled work. Configure it
to use the model sources or distributed Beholdd endpoints you already manage.
Other nodes can run inference and supply inventory through the existing Cluster
tools. Conversation ownership and task scheduling stay with the designated host.
An interrupted scheduled task can run again when the host restarts, so account
for that when scheduling work with external side effects.

Keep the desktop or desktop avatar visible when you need local voice capture.
Paired devices can still issue text requests and answer permitted tool approvals
when only Atoma Host is running.

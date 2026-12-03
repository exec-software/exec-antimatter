# Desktop plugin API

Antimatter’s renderer has a registry for trusted desktop UI contributions. Put the
plugin under `renderer/src/plugins/` and import its registration module from
`renderer/src/plugins/index.ts`. Plugins installed through the [local manifest
format](local-extensions.md#local-plugins) provide reviewed skills and MCP servers.

Register actions by ID and reference those IDs from any menu or toolbar. For example,
this plugin makes the same settings command available from Tools and the chat toolbar.

```tsx
// renderer/src/plugins/example/plugin.tsx
import { usePluginPreference } from '../host';
import { registerPlugin } from '../registry';

const settingsId = 'example.preferences';
const actionId = 'example.open-settings';

function ExampleSettings() {
  const [enabled, setEnabled] = usePluginPreference('example', 'showSummary', true);
  return (
    <label>
      <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
      Show summary
    </label>
  );
}

registerPlugin({
  id: 'example',
  name: 'Example',
  version: '1.0.0',
  description: 'Example desktop preferences',
  actions: [{
    id: actionId,
    title: 'Example settings',
    run: ({ openPluginSettings }) => openPluginSettings(settingsId),
  }],
  menus: [{ id: 'tools', title: 'Tools', order: 10, actions: [actionId] }],
  toolbars: [{ id: 'example.chat', title: 'Example', location: 'chat', actions: [actionId] }],
  settings: [{ id: settingsId, title: 'Example', render: ExampleSettings }],
});
```

- **Actions** can use `visible(context)` and `enabled(context)` to respond to the current
  page, workspace, or conversation. Keep those predicates synchronous and free of side effects.
  `usePluginHost().runAction(id)` checks both before dispatch and resolves to `false` when
  unavailable. Action errors are reported by the stock menus and toolbars.
- **Menus** with the same ID share one group. Contributions with lower `order` appear first.
  Use the `tools` and `developer` groups or declare your own.
- **Toolbars** can appear in `workspace`, `chat`, or `developer`. Supply action IDs, a React
  component in `render`, or both. Components can read live context through `usePluginHost()`.
- **Settings** appear under **Settings → Plugins**. `usePluginPreference()` stores JSON UI
  preferences in the desktop profile and updates other mounted controls using the same key.
  Pass a normalizer to validate stored values. Handle a setter error if persistence fails.
- **Tool windows** use a stripe launcher by default. For a panel launched by an action, set
  `launcher: 'menu'` and have the action call `openToolWindow(windowId)`. Opening a panel
  preserves its dock or floating position.
- **Activation** runs when the desktop plugin host mounts the plugin. `activate(host)` can
  call `host.getContext()`, subscribe with `host.onContextChanged(listener)`, or dispatch an
  action. Return a cleanup function for timers, listeners, and other resources you own.
  The host cleans up its context subscriptions on unmount or re-registration.

Prefix action, toolbar, settings, and window IDs with the plugin ID to avoid collisions.
See `renderer/src/plugins/inferencePlayground/plugin.tsx` for a plugin with multiple UI
contributions and `renderer/src/plugins/codeReview/plugin.tsx` for an activation hook.

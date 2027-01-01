# Model testing and chat imports

## Copyable project prompts

Open **Developer → Model test prompts**. Eight complete prompts are grouped into foldable
sections, from small command-line tools to integrated applications:

- Tiny tasks CLI and folder audit report.
- Offline recipe notebook and Kanban board.
- Inventory API and Markdown search index.
- Local issue tracker and CSV exploration studio.

Each prompt includes project requirements, workspace boundaries, verification, and bounded
delegation where it helps. Choose a disposable scratch workspace and the model to test, then
copy the full prompt into a new conversation. Copying does not create a chat, run tools, or
start inference. If clipboard permission is unavailable, **Select text** provides manual copying.
Compare the actual artifacts, tests, and tool use rather than response length.

## Import chats

Imported chats live under one collapsible **Imported** sidebar section with a nested row per
source, each with an import button. Choose a destination project on the import page. **Import from
default locations** shows the paths in a permission dialog.
Choose **Scan and import** to copy the supported sessions it finds. To review sessions individually,
use **Choose files** or the folder picker, select conversations in the preview, and click **Import selected**.

| Source | Default scan | Manual selection |
| --- | --- | --- |
| Claude | Claude Code JSONL sessions in `~/.claude/projects`, respecting `CLAUDE_CONFIG_DIR` | Claude Code JSONL or an extracted [Claude data export](https://support.claude.com/en/articles/9450526-export-your-claude-data) |
| Codex | Rollout JSONL in `~/.codex/sessions` and `~/.codex/archived_sessions`, respecting `CODEX_HOME` | Rollout JSONL files or a session folder |
| OpenCode | Read-only session history from `~/.local/share/opencode/opencode.db`, respecting `XDG_DATA_HOME` | [OpenCode JSON session exports](https://opencode.ai/docs/cli/#export) |
| Cursor | JSONL agent transcripts under `~/.cursor/projects` | JSONL agent transcripts or [Markdown chat exports](https://cursor.com/changelog/0-50) |
| Antigravity | [Local transcript logs](https://antigravity.google/docs/hooks/) under `~/.gemini/antigravity*/brain` | A session's `transcript.jsonl` |
| Gemini CLI | [Saved sessions](https://geminicli.com/docs/cli/session-management/) under `~/.gemini/tmp`, respecting `GEMINI_CLI_HOME` | Session JSON or JSONL |

To export one OpenCode conversation for manual import, replace `SESSION_ID` with its session ID.

```sh
opencode export SESSION_ID > session.json
```

Automatic OpenCode imports query the local session tables and support recognized v1 and v2 database
layouts. The Antigravity importer requires locally recorded text transcripts. Extract ZIP archives
before using the picker. Cloud-only chats, prompt-only Codex history, ChatGPT account exports, and
encrypted Antigravity stores are outside the supported formats.

You can rename, delete, pin, and move imported chats into your own projects like other
conversations; dragging a pinned chat onto a project also unpins it. Claude Code and Codex titles
prefer later custom titles or session summaries over the first prompt. Search also finds imports
in folded groups and sidebar sections you have hidden.

### Preservation and limits

- Import creates new Antimatter IDs and appends copies atomically. It does not write to source
  files, replace existing chats, change the active conversation, or discard drafts and pins.
- The source conversation ID identifies duplicates. Re-importing skips the existing copy; it
  is not a live sync and does not merge later source messages.
- Supported text and tool calls/results retain their transcript positions. Missing results are
  marked as incomplete historical records. Commands never replay, and imported tool records
  cannot request approval, open previews, or reconnect to live subagents.
- Source system/developer prompts and hidden reasoning are not imported as instructions.
  Provider configuration, working directories, and access permissions are not inherited.
  Imported conversations start with Ask access and no workspace selected.
- Attachments and unsupported media are placeholders. Embedded Markdown images in an imported
  conversation are not loaded automatically. Import does not fetch URLs or attachment paths.
- Source branches are resolved from available parent links, with notes about excluded branches.
  Codex rollback logs that cannot be reconstructed safely are refused.
- Imports are local, but the text itself may contain private data. Continuing a conversation
  sends its history to the model/provider you choose; review it first.
- The picker accepts up to 200 files and 1,000 preview candidates, with limits of 32 MiB per file
  and 64 MiB per batch. Previews expire after 15 minutes. Automatic imports use available slots in
  the 200-conversation store, starting with newer conversations.

## Verification

`npm test` covers parser variants, bounds, duplicate detection, inert tool history, persistence,
failure atomicity, and sidebar behavior. `npm run bundle` builds the production renderer and
preloads. With a built renderer assets directory, run:

```sh
node scripts/smoke-chat-import-renderer.mjs /path/to/dist-electron/renderer/assets
```

This uses synthetic chats and mocked picker/clipboard/IPC in an isolated Electron profile. It
does not open real conversation files, start inference, or launch Antimatter's main process.

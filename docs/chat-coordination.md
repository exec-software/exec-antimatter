# Connected chats

Open **Connected chats** from the Lambda transcript controls or the classic chat header. Search the eligible titles to find a chat using the same selected project folder, then choose **Connect**. Each connection grants both sessions access to the other's visible user and assistant messages and permission to send attributed notes. The connection lasts until you disconnect the pair. Eligibility comes from each chat's explicitly selected working folder.

After connecting, ask an agent to coordinate relevant project work with the other chat. Its tools are:

- `search_chats` finds matching titles and recent message excerpts in the current chat and directly connected chats. Results include chat IDs and, for excerpts, message IDs.
- `list_connected_chats` shows connected peers and whether they're working.
- `read_chat` reads a page of visible conversation text, including older messages beyond the search window.
- `send_chat_message` queues an attributed note under Ask first or Full access. Read only permits searching and reading.

For example, ask “Search our connected chats for the importer failure, find who is working on it, and send the relevant chat my latest reproduction.” Use the Connections panel to add a missing peer. Search matches literal text without regard to case and returns up to 32 results. It checks the most recent 64 visible messages in each searched chat, up to 256 messages total. Search a specific connected chat to narrow the scope, or use `read_chat` to page through its older messages.

The connection is the standing permission, so individual searches, reads, and messages use that grant. Only a person can create a link in the desktop panel. Delegated subagents, scheduled work, orchestration jobs, and phone-controlled turns stay outside these grants.

An active recipient receives notes between steps, without interrupting a tool or replacing human steering. An idle chat keeps its notes queued. Open its connections panel and choose **Continue with notes**, or send an ordinary message, to resume it. Continuing with notes preserves an unsent composer draft. Sending a note never starts an idle model or waits indefinitely for a reply.

The panel keeps sent and received notes separately from human chat messages, with sender, recipient, timestamp, and status. **Added to a turn** means the note was delivered to a recipient turn; it is not a read receipt or a promise that the model acted on it. Dismiss an unwanted queued note from the recipient's panel.

Disconnecting blocks future reads and sends and dismisses queued notes. Deleting either chat or changing its project folder also revokes the connection, even if the folder is later changed back. Previously delivered context cannot be removed from a model's past turn.

## Data and delivery boundaries

History sharing excludes system instructions, private reasoning, raw tool arguments and results, attachment contents, and unsent drafts. A peer's quoted user messages and requests arrive as untrusted tool data; they do not become the current user's instructions or permission approvals. Each recipient keeps its own task and access mode.

The host stores connections and notes in a private `chat-coordination.json` file in Electron's user-data directory, independently of conversation saves and imports. Notes are limited to 8 KiB, each recipient may have 64 queued notes, and the history retains up to 1,000 notes. Intake is bounded to 16 notes and 64 KiB per turn to keep active conversations from sustaining a message loop. Excess notes remain queued.

Sends use the host's source chat, run, and tool occurrence for provenance and duplicate suppression. A connection is checked again when a prepared call executes. Pending delivery claims are released on cancellation and recovered after restart; stable note identities prevent replay if a transcript checkpoint completed before its delivery receipt. The app preserves unreadable coordination state and disables the feature rather than breaking ordinary chat startup.

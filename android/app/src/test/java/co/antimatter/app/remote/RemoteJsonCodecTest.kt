package co.antimatter.app.remote

import co.antimatter.app.domain.ModelKey
import co.antimatter.app.domain.AccessMode
import co.antimatter.app.domain.ChatAlertCompletion
import co.antimatter.app.domain.ChatAlertKey
import co.antimatter.app.domain.ThreadKey
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class RemoteJsonCodecTest {
    @Test
    fun `bootstrap notification identities are scoped to the connected host`() {
        val endpoint = WorkspaceEndpoint.parse("Computer", "https://127.0.0.1:43128").getOrThrow()
        val snapshot = """
            {"protocolVersion":1,"host":{"id":"computer","name":"Computer"},"workspace":{"id":"workspace"},
             "cursor":{"epoch":"epoch","sequence":25},
             "chatAlerts":{"pendingApprovals":[{"threadId":"pending","requestId":"review","approvalId":"approval"}, {"approvalId":"invalid"}],
                "completedReplies":[{"threadId":"finished","requestId":"reply","sequence":23}]}}
        """.trimIndent()
        val alerts = requireNotNull(RemoteJsonCodec.snapshot(snapshot, endpoint).chatAlerts)
        assertEquals(setOf(ChatAlertKey(ThreadKey("computer", "pending"), "review", "approval")), alerts.pendingApprovals)
        assertEquals(listOf(ChatAlertCompletion(ChatAlertKey(ThreadKey("computer", "finished"), "reply"), 23)), alerts.completedReplies)
        val olderHost = JSONObject(snapshot).apply { remove("chatAlerts") }
        assertNull(RemoteJsonCodec.snapshot(olderHost.toString(), endpoint).chatAlerts)
    }

    @Test
    fun `steering and cancellation encode exact note identities`() {
        val queued = WorkspaceCommand.SteerTurn("host", "project", "note", "thread", "request",
            "Please pause", clientNoteId = "note")
        val queuedRequest = JSONObject(RemoteJsonCodec.command(queued, "workspace"))
        assertEquals("turn.steer", queuedRequest.getString("kind"))
        assertFalse(queuedRequest.getJSONObject("payload").getBoolean("now"))
        assertEquals("note", queuedRequest.getJSONObject("payload").getString("clientNoteId"))
        val promote = queued.copy(commandId = "promotion", clientNoteId = null, guidanceId = "note", now = true)
        val promotion = JSONObject(RemoteJsonCodec.command(promote, "workspace")).getJSONObject("payload")
        assertEquals(true, promotion.getBoolean("now"))
        assertEquals("note", promotion.getString("guidanceId"))
        val cancel = WorkspaceCommand.UnsteerTurn("host", "project", "cancel", "thread", "request", "note")
        val cancellation = JSONObject(RemoteJsonCodec.command(cancel, "workspace"))
        assertEquals("turn.unsteer", cancellation.getString("kind"))
        assertEquals("note", cancellation.getJSONObject("payload").getString("guidanceId"))
    }

    @Test
    fun `accepted dispatch outcome can report a steering conflict`() {
        val (status, failure) = requireNotNull(RemoteJsonCodec.commandRejection(
            """{"receipt":{"disposition":"accepted"},"outcome":{"state":"failed",
                "failure":{"code":"STEER_CHANGED","status":409,"message":"That note is no longer queued."}}}""",
        ))
        assertEquals(409, status)
        assertEquals("STEER_CHANGED", JSONObject(failure).getString("code"))
        assertNull(RemoteJsonCodec.commandRejection("""{"receipt":{"disposition":"accepted"}}"""))
    }

    @Test
    fun `slash-bearing catalog model identifiers are valid`() {
        assertEquals("org/nemotron-super", validateRemoteModelId("org/nemotron-super"))
    }

    @Test
    fun `desktop approval resolution values are accepted`() {
        assertEquals(ApprovalResolution.APPROVED, parseRemoteApprovalResolution("approved"))
        assertEquals(ApprovalResolution.DECLINED, parseRemoteApprovalResolution("declined"))
        // Keep older alpha hosts safe while the desktop producer moves from allowed to approved.
        assertEquals(ApprovalResolution.APPROVED, parseRemoteApprovalResolution("allowed"))
    }

    @Test
    fun `event protocol versions fail closed`() {
        assertEquals(REMOTE_PROTOCOL_VERSION, validateRemoteEventProtocolVersion(REMOTE_PROTOCOL_VERSION))
        assertThrows(IllegalArgumentException::class.java) { validateRemoteEventProtocolVersion(2) }
    }

    @Test
    fun `accepted command dispatch failures are typed`() {
        val event = remoteCommandFailure(
            commandId = "command-1",
            requestId = "request-1",
            code = "dispatch_failed",
            userMessage = "Refresh the workspace.",
            retryable = true,
        )

        assertEquals("command-1", event.commandId)
        assertEquals("request-1", event.requestId)
        assertEquals("dispatch_failed", event.code)
        assertEquals("Refresh the workspace.", event.userMessage)
        assertEquals(true, event.retryable)
    }

    @Test
    fun `model selection is a revisioned host command`() {
        val command = WorkspaceCommand.SetThreadModel(
            hostId = "host-1",
            projectId = "project-1",
            commandId = "command-1",
            threadId = "thread-1",
            expectedRevision = "7",
            model = ModelKey("provider-1", "org/nemotron-super"),
        )

        assertEquals("thread.set_model", workspaceCommandKind(command))
        assertEquals("7", command.expectedRevision)
        assertEquals("thread-1", command.threadId)
        assertEquals("org/nemotron-super", command.model.modelId)
    }

    @Test
    fun `turn start carries the exact conversation revision`() {
        val command = WorkspaceCommand.StartTurn(
            hostId = "host-1",
            projectId = "project-1",
            commandId = "command-1",
            threadId = "thread-1",
            requestId = "request-1",
            userMessageId = "user-1",
            responseMessageId = "response-1",
            expectedRevision = "17",
            model = ModelKey("provider-1", "org/nemotron-super"),
            content = "Continue.",
            attachmentIds = emptyList(),
            accessMode = AccessMode.ASK,
        )

        assertEquals("turn.start", workspaceCommandKind(command))
        assertEquals("17", workspaceCommandExpectedRevision(command))
        assertEquals("thread-1", command.threadId)
    }
}

package co.antimatter.app.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CancellationException

class ChatSearchTest {
    @Test
    fun `literal case insensitive search returns each occurrence at its UTF-16 offsets`() {
        val message = ChatMessage("reply", MessageRole.ASSISTANT, "😀 FIX? then fix?", 1L)

        assertEquals(
            listOf(ChatSearchMatch("reply", 3, 7), ChatSearchMatch("reply", 13, 17)),
            findInChat(listOf(message), "FiX?"),
        )
        assertTrue(findInChat(listOf(message), ".*").isEmpty())
    }

    @Test
    fun `steering matches sit at their transcript position between prose and other messages`() {
        val reply = ChatMessage(
            "reply",
            MessageRole.ASSISTANT,
            "TARGET target",
            1L,
            steering = listOf(SteeringNote("note", "Target the source", SteeringStatus.DELIVERED, 7)),
        )
        val followUp = ChatMessage("next", MessageRole.USER, "Another target", 2L)

        assertEquals(
            listOf(
                ChatSearchMatch("reply", 0, 6),
                ChatSearchMatch("reply", 0, 6, "note"),
                ChatSearchMatch("reply", 7, 13),
                ChatSearchMatch("next", 8, 14),
            ),
            findInChat(listOf(reply, followUp), "target"),
        )
        assertTrue(findInChat(listOf(reply, followUp), " ").isEmpty())
    }

    @Test
    fun `dense results can jump directly across steering boundaries without losing matches`() {
        val reply = ChatMessage(
            "reply",
            MessageRole.ASSISTANT,
            "a".repeat(200_000),
            createdAtMillis = 1L,
            steering = listOf(
                SteeringNote("later", "a", SteeringStatus.QUEUED, 200_010),
                SteeringNote("middle", "aa", SteeringStatus.DELIVERED, 100_000),
            ),
        )
        val matches = findInChat(listOf(reply), "a")
        val firstNote = ChatSearchMatch("reply", 0, 1, "middle")
        val proseAfterNote = ChatSearchMatch("reply", 100_000, 100_001)
        assertEquals(200_003, matches.size)
        assertEquals(firstNote, matches[100_000])
        assertEquals(100_000, matches.indexOf(firstNote))
        assertEquals(proseAfterNote, matches[100_002])
        assertEquals(100_002, matches.indexOf(proseAfterNote))
        assertEquals(ChatSearchMatch("reply", 0, 1, "later"), matches.last())
    }

    @Test
    fun `dense searches allow cancellation inside a single message`() {
        val message = ChatMessage("reply", MessageRole.ASSISTANT, "a".repeat(20_000), 1L)
        var checks = 0
        assertThrows(CancellationException::class.java) {
            findInChat(listOf(message), "a") {
                if (++checks == 3) throw CancellationException()
            }
        }
    }

    @Test
    fun `streaming search reuses unchanged history without rescanning offset tables`() {
        val history = List(24) { index -> ChatMessage("old-$index", MessageRole.ASSISTANT, "token ".repeat(8_192), index.toLong()) }
        val live = ChatMessage("live", MessageRole.ASSISTANT, "A token", 25L)
        val search = ChatSearchIndex("token")
        val before = search.find(history + live) {}
        val updated = history.toMutableList().apply {
            this[0] = first().copy(failed = true)
            add(live.copy(content = "A token and a token"))
        }
        var freshChecks = 0
        val fresh = findInChat(updated, "token") { freshChecks++ }
        var incrementalChecks = 0
        val after = search.find(updated) { incrementalChecks++ }

        assertEquals(fresh.size, after.size)
        assertEquals(fresh.last(), after.last())
        assertEquals(before.size + 1, after.size)
        assertEquals("earlier results stay unchanged", ChatSearchMatch("live", 2, 7), before.last())
        assertTrue("expected fewer scan checkpoints, got $incrementalChecks of $freshChecks", incrementalChecks * 4 < freshChecks)
    }

    @Test
    fun `incremental search reflects corrected text, edited steering, and removed messages`() {
        val revised = ChatMessage("edited", MessageRole.ASSISTANT, "target", 1L,
            steering = listOf(SteeringNote("note", "unused", SteeringStatus.QUEUED, 6)))
        val removed = ChatMessage("removed", MessageRole.USER, "Target here as well", 2L)
        val kept = ChatMessage("kept", MessageRole.ASSISTANT, "New target", 3L)
        val search = ChatSearchIndex("target")
        assertEquals(3, search.find(listOf(revised, removed, kept)) {}.size)

        val corrected = revised.copy(content = "Edited", steering = listOf(revised.steering.single().copy(text = "Target said here")))
        val result = search.find(listOf(corrected, kept)) {}
        val note = ChatSearchMatch("edited", 0, 6, "note")
        assertEquals(listOf(note, ChatSearchMatch("kept", 4, 10)), result)
        assertEquals(0, result.indexOf(note))
        assertEquals(-1, result.indexOf(ChatSearchMatch("removed", 0, 6)))
    }
}

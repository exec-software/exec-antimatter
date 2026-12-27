package co.antimatter.app.domain

/** UTF-16 offsets into a message or one of its visible steering notes. */
data class ChatSearchMatch(
    val messageId: String,
    val start: Int,
    val end: Int,
    val steeringId: String? = null,
)

fun findInChat(
    messages: List<ChatMessage>,
    query: String,
    checkCancellation: () -> Unit = {},
): List<ChatSearchMatch> = ChatSearchIndex(query).find(messages, checkCancellation)

/** One open query can reuse immutable historical rows while the active reply is changing. */
internal class ChatSearchIndex(private val query: String) {
    private var previous = emptyList<IndexedMessage>()

    fun find(messages: List<ChatMessage>, checkCancellation: () -> Unit): List<ChatSearchMatch> {
        if (query.isBlank()) return emptyList()

        val indexed = ArrayList<IndexedMessage>(messages.size)
        val sections = ArrayList<MatchSection>()
        var matchCount = 0
        messages.forEachIndexed { index, message ->
            checkCancellation()
            val entry = previous.getOrNull(index)?.takeIf {
                // Snapshots may replace a message with the same ID. Only reuse its original text
                // and steering list, including when tool updates copy the enclosing message.
                it.id == message.id && it.content === message.content && it.steering === message.steering
            } ?: IndexedMessage(message.id, message.content, message.steering, indexMessage(message, checkCancellation))
            indexed.add(entry)
            for (section in entry.sections) {
                sections.add(section.copy(firstIndex = matchCount))
                matchCount += section.until - section.from
            }
        }
        previous = indexed
        return ChatSearchMatches(sections, matchCount, query.length)
    }

    private fun indexMessage(message: ChatMessage, checkCancellation: () -> Unit): List<MatchSection> {
        val body = MatchOffsets(message.content, query, checkCancellation)
        val sections = mutableListOf<MatchSection>()
        fun section(offsets: MatchOffsets, from: Int, until: Int, steeringId: String? = null) {
            if (until > from) {
                sections.add(MatchSection(message.id, steeringId, offsets, from, until, 0))
            }
        }
        var bodyFrom = 0
        for (note in message.steering.sortedBy { it.contentOffset.coerceIn(0, message.content.length) }) {
            val bodyUntil = body.firstAtOrAfter(note.contentOffset.coerceIn(0, message.content.length))
            section(body, bodyFrom, bodyUntil)
            val offsets = MatchOffsets(note.text, query, checkCancellation)
            section(offsets, 0, offsets.size, note.id)
            bodyFrom = bodyUntil
        }
        section(body, bodyFrom, body.size)
        return sections
    }

    private data class IndexedMessage(
        val id: String,
        val content: String,
        val steering: List<SteeringNote>,
        val sections: List<MatchSection>,
    )
}

/** A dense result set keeps one primitive offset per match. Rows are materialized on demand. */
private class MatchOffsets(content: String, query: String, checkCancellation: () -> Unit) {
    private var starts = IntArray(0)
    var size = 0
        private set

    init {
        var cursor = 0
        while (cursor <= content.length - query.length) {
            if (size % 1024 == 0) checkCancellation()
            val found = content.indexOf(query, startIndex = cursor, ignoreCase = true)
            if (found < 0) break
            if (size == starts.size) starts = starts.copyOf(maxOf(16, size * 2))
            starts[size++] = found
            cursor = found + query.length
        }
    }

    operator fun get(index: Int): Int = starts[index]
    fun indexOf(offset: Int, from: Int, until: Int): Int = starts.binarySearch(offset, from, until)

    fun firstAtOrAfter(offset: Int): Int = indexOf(offset, 0, size).let { if (it >= 0) it else -it - 1 }
}

private data class MatchSection(
    val messageId: String,
    val steeringId: String?,
    val offsets: MatchOffsets,
    val from: Int,
    val until: Int,
    val firstIndex: Int,
)

private class ChatSearchMatches(
    private val sections: List<MatchSection>,
    override val size: Int,
    private val queryLength: Int,
) : AbstractList<ChatSearchMatch>() {
    override fun get(index: Int): ChatSearchMatch {
        if (index !in indices) throw IndexOutOfBoundsException("Index $index, size $size")
        val sectionIndex = sections.binarySearchBy(index) { it.firstIndex }
        val section = sections[if (sectionIndex >= 0) sectionIndex else -sectionIndex - 2]
        val start = section.offsets[section.from + index - section.firstIndex]
        return ChatSearchMatch(section.messageId, start, start + queryLength, section.steeringId)
    }

    override fun indexOf(element: ChatSearchMatch): Int {
        if (element.end - element.start != queryLength) return -1
        for (section in sections) {
            if (section.messageId != element.messageId || section.steeringId != element.steeringId) continue
            val index = section.offsets.indexOf(element.start, section.from, section.until)
            if (index >= 0) return section.firstIndex + index - section.from
        }
        return -1
    }
}

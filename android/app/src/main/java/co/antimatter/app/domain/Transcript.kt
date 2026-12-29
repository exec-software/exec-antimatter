package co.antimatter.app.domain

sealed interface TranscriptPart {
    val key: String

    data class Text(
        override val key: String,
        val text: String,
        val start: Int,
        val end: Int,
    ) : TranscriptPart

    data class Tools(
        override val key: String,
        val tools: List<ToolActivity>,
        val offset: Int? = null,
        val legacy: Boolean = false,
    ) : TranscriptPart

    data class Steering(val note: SteeringNote) : TranscriptPart {
        override val key: String get() = "steering:${note.id}"
    }
}

/**
 * Places each tool occurrence and steering note at its UTF-16 text boundary. Calls sharing an
 * offset stay in first-seen order. Old activities without a position are grouped at the end.
 */
fun buildTranscriptParts(
    content: String,
    tools: List<ToolActivity>,
    steering: List<SteeringNote> = emptyList(),
): List<TranscriptPart> {
    val (positioned, legacy) = tools.partition { it.contentOffset != null }
    val toolsAtOffset = positioned.groupBy { requireNotNull(it.contentOffset).coerceIn(0, content.length) }
    val steeringAtOffset = steering.groupBy { it.contentOffset.coerceIn(0, content.length) }

    val parts = mutableListOf<TranscriptPart>()
    var cursor = 0
    for (offset in (toolsAtOffset.keys + steeringAtOffset.keys).sorted()) {
        if (offset > cursor) {
            parts += TranscriptPart.Text(
                key = "text:$cursor",
                text = content.substring(cursor, offset),
                start = cursor,
                end = offset,
            )
        }

        toolsAtOffset[offset]?.let { group ->
            parts += TranscriptPart.Tools(key = "tools:$offset", tools = group, offset = offset)
        }
        steeringAtOffset[offset]?.forEach { note ->
            parts += TranscriptPart.Steering(note)
        }
        cursor = offset
    }

    if (cursor < content.length) {
        parts += TranscriptPart.Text(
            key = "text:$cursor",
            text = content.substring(cursor),
            start = cursor,
            end = content.length,
        )
    }
    if (legacy.isNotEmpty()) {
        parts += TranscriptPart.Tools(key = "tools:legacy", tools = legacy, legacy = true)
    }
    return parts
}

fun settleRestoredToolActivities(tools: List<ToolActivity>): List<ToolActivity> = tools.map { activity ->
    if (activity.status in setOf(ToolStatus.PENDING, ToolStatus.RUNNING) || activity.awaitingApproval) {
        activity.copy(
            status = ToolStatus.FAILED,
            awaitingApproval = false,
            resultPreview = activity.resultPreview ?: "Interrupted before this action finished.",
        )
    } else {
        activity
    }
}

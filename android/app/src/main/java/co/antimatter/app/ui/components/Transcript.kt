package co.antimatter.app.ui.components

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.HourglassTop
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Pending
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import co.antimatter.app.domain.ChatMessage
import co.antimatter.app.domain.ChatSearchMatch
import co.antimatter.app.domain.ActiveTurn
import co.antimatter.app.domain.inferenceStatus
import co.antimatter.app.domain.Conversation
import co.antimatter.app.domain.MessageRole
import co.antimatter.app.domain.PreviewKind
import co.antimatter.app.domain.PreviewRef
import co.antimatter.app.domain.SteeringNote
import co.antimatter.app.domain.SteeringStatus
import co.antimatter.app.domain.ToolActivity
import co.antimatter.app.domain.ToolStatus
import co.antimatter.app.domain.TranscriptPart
import co.antimatter.app.domain.buildTranscriptParts
import co.antimatter.app.ui.theme.ClayAccent
import co.antimatter.app.ui.theme.ClayBorder
import co.antimatter.app.ui.theme.ClayError
import co.antimatter.app.ui.theme.ClayPrimary
import co.antimatter.app.ui.theme.ClaySurfaceAlt
import co.antimatter.app.ui.theme.ClayText
import co.antimatter.app.ui.theme.ClayTextMuted
import co.antimatter.app.ui.theme.ClayTextSubtle
import co.antimatter.app.ui.theme.ClayWarning
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first

@Composable
fun Transcript(
    conversation: Conversation?,
    isStreaming: Boolean,
    onResolveApproval: (ToolActivity, Boolean) -> Unit,
    onOpenPreview: (PreviewRef) -> Unit,
    modifier: Modifier = Modifier,
    activeTurn: ActiveTurn? = null,
    latestRequest: Int = 0,
    searchOpen: Boolean = false,
    searchMatch: ChatSearchMatch? = null,
) {
    val messages = conversation?.messages.orEmpty()
    if (messages.isEmpty() && !isStreaming) {
        EmptyConversation(modifier)
        return
    }

    // The footer is a stable anchor below the last message, including when that
    // message is taller than the viewport. Opening another thread starts at its
    // own footer immediately.
    val listState = remember(conversation?.threadKey) { LazyListState(firstVisibleItemIndex = messages.size) }
    var followLatest by remember(listState) { mutableStateOf(true) }
    var revealMatch by remember(listState) { mutableStateOf<ChatSearchMatch?>(null) }
    val searching by rememberUpdatedState(searchOpen)
    val readerScroll = remember(listState) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y > 0 && listState.canScrollBackward) {
                    followLatest = false
                }
                return Offset.Zero
            }
        }
    }
    val showJump by remember(listState) {
        derivedStateOf { !followLatest && listState.canScrollForward }
    }

    LaunchedEffect(listState) {
        // Observe measured content and viewport changes together. Moving to the
        // footer in the next layout keeps up with streaming and keyboard resizing.
        snapshotFlow { Triple(listState.isScrollInProgress, listState.canScrollForward, listState.layoutInfo) }
            .collect { (scrolling, hasNewer, layout) ->
                when {
                    searching -> Unit
                    scrolling && hasNewer -> followLatest = false
                    !scrolling && !hasNewer -> followLatest = true
                    !scrolling && followLatest && layout.totalItemsCount > 0 ->
                        listState.requestScrollToItem(layout.totalItemsCount - 1)
                }
            }
    }

    LaunchedEffect(listState, searchMatch) {
        revealMatch = null
        val target = searchMatch ?: return@LaunchedEffect
        val index = messages.indexOfFirst { it.id == target.messageId }
        if (index < 0) return@LaunchedEffect
        followLatest = false
        if (listState.layoutInfo.visibleItemsInfo.none { it.index == index }) {
            listState.scrollToItem(index)
        }
        // The item must be in the lazy list before its matching line can request visibility.
        revealMatch = target
    }

    LaunchedEffect(listState, latestRequest) {
        if (latestRequest > 0) {
            followLatest = true
            listState.requestScrollToItem(messages.size)
        }
    }

    Box(modifier = modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().nestedScroll(readerScroll),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            itemsIndexed(messages, key = { _, message -> "message:${message.id}" }) { index, message ->
                val match = searchMatch?.takeIf { it.messageId == message.id }
                MessageItem(
                    message = message,
                    activeResponse = message.id == activeTurn?.responseMessageId,
                    searchMatch = match,
                    revealSearchMatch = match != null && revealMatch == match,
                    onResolveApproval = onResolveApproval,
                    onOpenPreview = onOpenPreview,
                    modifier = Modifier.fillMaxWidth().widthIn(max = 768.dp)
                        .padding(bottom = if (index < messages.lastIndex || isStreaming) 24.dp else 0.dp),
                )
            }
            item(key = "latest") {
                if (isStreaming) StreamingStatus(activeTurn) else Spacer(Modifier.height(1.dp))
            }
        }
        if (showJump && !searchOpen) {
            SmallFloatingActionButton(
                onClick = {
                    followLatest = true
                    listState.requestScrollToItem(messages.size)
                },
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp),
                shape = CircleShape,
                containerColor = ClaySurfaceAlt,
                contentColor = ClayAccent,
            ) {
                Icon(Icons.Outlined.ArrowDownward, contentDescription = "Jump to latest message")
            }
        }
    }
}

@Composable
private fun StreamingStatus(activeTurn: ActiveTurn?) {
    val status = inferenceStatus(activeTurn)
    Row(
        modifier = Modifier.fillMaxWidth().widthIn(max = 768.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AtomMark(Modifier.size(22.dp))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(status.label, color = ClayAccent, style = MaterialTheme.typography.bodyMedium)
            status.detail?.let { detail ->
                Text(detail, color = ClayTextMuted, style = MaterialTheme.typography.bodySmall)
            }
            status.progress?.let { progress ->
                LinearProgressIndicator(
                    progress = { progress }, color = ClayAccent, trackColor = ClaySurfaceAlt,
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                )
            }
        }
    }
}

@Composable
private fun EmptyConversation(modifier: Modifier = Modifier) {
    Box(modifier = modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            AtomMark(Modifier.size(64.dp))
            Spacer(Modifier.height(20.dp))
            Text("What are we building?", style = MaterialTheme.typography.titleLarge, color = ClayText)
            Spacer(Modifier.height(8.dp))
            Text(
                "Start a conversation in a connected workspace.",
                style = MaterialTheme.typography.bodyMedium,
                color = ClayTextMuted,
            )
        }
    }
}

@Composable
private fun MessageItem(
    message: ChatMessage,
    activeResponse: Boolean,
    searchMatch: ChatSearchMatch?,
    revealSearchMatch: Boolean,
    onResolveApproval: (ToolActivity, Boolean) -> Unit,
    onOpenPreview: (PreviewRef) -> Unit,
    modifier: Modifier = Modifier,
) {
    val bodyMatch = searchMatch?.takeIf { it.steeringId == null }
    when (message.role) {
        MessageRole.USER -> Row(modifier, horizontalArrangement = Arrangement.End) {
            Surface(
                color = ClaySurfaceAlt,
                contentColor = ClayText,
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxWidth(0.86f).widthIn(max = 640.dp),
            ) {
                SelectionContainer {
                    TranscriptText(
                        message.content,
                        style = MaterialTheme.typography.bodyLarge,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                        match = bodyMatch,
                        reveal = revealSearchMatch,
                    )
                }
            }
        }

        MessageRole.ASSISTANT -> Column(modifier) {
            if (message.sourceName != null) {
                Text(
                    text = message.sourceName,
                    color = ClayTextSubtle,
                    style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.padding(bottom = 8.dp),
                )
            }
            val parts = remember(message.content, message.tools, message.steering) {
                buildTranscriptParts(message.content, message.tools, message.steering)
            }
            parts.forEach { part ->
                key(part.key) {
                    when (part) {
                        is TranscriptPart.Text -> SelectionContainer {
                            TranscriptText(
                                text = part.text,
                                color = if (message.failed) ClayError else ClayText,
                                style = MaterialTheme.typography.bodyLarge,
                                offset = part.start,
                                match = bodyMatch,
                                reveal = revealSearchMatch,
                            )
                        }

                        is TranscriptPart.Tools -> ToolGroup(part, onResolveApproval, onOpenPreview)
                        is TranscriptPart.Steering -> SteeringNoteRow(
                            part.note,
                            activeResponse,
                            searchMatch?.takeIf { it.steeringId == part.note.id },
                            revealSearchMatch,
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                }
            }
        }

        MessageRole.SYSTEM -> TranscriptText(
            message.content,
            color = ClayTextSubtle,
            style = MaterialTheme.typography.bodyMedium,
            modifier = modifier.padding(horizontal = 20.dp),
            match = bodyMatch,
            reveal = revealSearchMatch,
        )
    }
}

@Composable
private fun SteeringNoteRow(
    note: SteeringNote,
    activeResponse: Boolean,
    match: ChatSearchMatch?,
    reveal: Boolean,
) {
    val (status, color) = when (note.status) {
        SteeringStatus.QUEUED -> if (activeResponse) {
            "Steering queued" to ClayAccent
        } else {
            "Steering delivery not confirmed" to ClayWarning
        }
        SteeringStatus.DELIVERED -> "Steering delivered" to ClayAccent
        SteeringStatus.UNDELIVERED -> "Steering undelivered" to ClayWarning
        SteeringStatus.REPLACED -> "Steering replaced" to ClayTextSubtle
        SteeringStatus.CANCELLED -> "Steering canceled" to ClayTextSubtle
    }
    Surface(
        color = ClaySurfaceAlt,
        contentColor = ClayText,
        shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, ClayBorder),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            Text(status, color = color, style = MaterialTheme.typography.labelMedium)
            Spacer(Modifier.height(4.dp))
            SelectionContainer {
                TranscriptText(note.text, style = MaterialTheme.typography.bodyMedium, match = match, reveal = reveal)
            }
        }
    }
}

@Composable
private fun TranscriptText(
    text: String,
    style: TextStyle,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    offset: Int = 0,
    match: ChatSearchMatch? = null,
    reveal: Boolean = false,
) {
    val start = (match?.start ?: 0) - offset
    val end = (match?.end ?: 0) - offset
    if (match == null || end <= 0 || start >= text.length) {
        Text(text, modifier = modifier, style = style, color = color)
        return
    }
    val highlighted = remember(text, start, end) {
        buildAnnotatedString {
            append(text)
            addStyle(SpanStyle(background = ClayWarning, color = Color.Black), start.coerceAtLeast(0), end.coerceAtMost(text.length))
        }
    }
    val requester = remember { BringIntoViewRequester() }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        highlighted,
        modifier = modifier.bringIntoViewRequester(requester),
        style = style,
        color = color,
        onTextLayout = { layout = it },
    )
    if (reveal && start >= 0) {
        LaunchedEffect(requester, match) {
            val measured = snapshotFlow { layout }.filterNotNull().first()
            val line = measured.getLineForOffset(start)
            requester.bringIntoView(
                Rect(0f, measured.getLineTop(line), measured.size.width.toFloat(), measured.getLineBottom(line)),
            )
        }
    }
}

@Composable
private fun ToolGroup(
    part: TranscriptPart.Tools,
    onResolveApproval: (ToolActivity, Boolean) -> Unit,
    onOpenPreview: (PreviewRef) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (part.legacy) {
            Text(
                "Earlier tool position was not recorded",
                color = ClayTextSubtle,
                style = MaterialTheme.typography.labelMedium,
            )
        }
        part.tools.forEach { activity -> ToolActivityRow(activity, onResolveApproval, onOpenPreview) }
    }
}

@Composable
private fun ToolActivityRow(
    activity: ToolActivity,
    onResolveApproval: (ToolActivity, Boolean) -> Unit,
    onOpenPreview: (PreviewRef) -> Unit,
) {
    var expanded by remember(activity.activityId, activity.callId) { mutableStateOf(activity.awaitingApproval) }
    Surface(
        color = if (activity.awaitingApproval) ClaySurfaceAlt else Color.Transparent,
        contentColor = ClayText,
        shape = MaterialTheme.shapes.small,
        border = if (activity.awaitingApproval) BorderStroke(1.dp, ClayPrimary) else null,
        modifier = Modifier.fillMaxWidth().animateContentSize(),
    ) {
        Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { expanded = !expanded },
            ) {
                ToolStatusIcon(activity.status)
                Spacer(Modifier.width(8.dp))
                Text(
                    activity.summary,
                    color = ClayText,
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = if (expanded) 3 else 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    if (expanded) Icons.Outlined.KeyboardArrowUp else Icons.Outlined.KeyboardArrowDown,
                    contentDescription = if (expanded) "Collapse tool details" else "Expand tool details",
                    tint = ClayTextSubtle,
                    modifier = Modifier.size(20.dp),
                )
            }
            if (expanded) {
                HorizontalDivider(color = ClayBorder, modifier = Modifier.padding(vertical = 9.dp))
                Text("Arguments", color = ClayTextSubtle, style = MaterialTheme.typography.labelMedium)
                Text(
                    activity.argumentsPreview.ifBlank { "No arguments" },
                    color = ClayTextMuted,
                    style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                    modifier = Modifier.padding(top = 3.dp),
                )
                activity.resultPreview?.let { result ->
                    Spacer(Modifier.height(9.dp))
                    Text("Result", color = ClayTextSubtle, style = MaterialTheme.typography.labelMedium)
                    Text(
                        result,
                        color = ClayTextMuted,
                        style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                        modifier = Modifier.padding(top = 3.dp),
                    )
                }
                if (activity.awaitingApproval) {
                    Spacer(Modifier.height(10.dp))
                    Text(
                        activity.approvalReason ?: "This action needs your approval before the host may continue.",
                        color = ClayTextMuted,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    activity.approvalDetails?.let { details ->
                        Text(
                            details,
                            color = ClayText,
                            style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                            modifier = Modifier.padding(top = 6.dp),
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(onClick = { onResolveApproval(activity, false) }) {
                            Text("Decline", color = ClayTextMuted)
                        }
                        Spacer(Modifier.width(8.dp))
                        Button(
                            onClick = { onResolveApproval(activity, true) },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = ClayPrimary,
                                contentColor = Color.Black,
                            ),
                        ) {
                            Text("Allow once")
                        }
                    }
                }
                activity.preview?.let { preview ->
                    Spacer(Modifier.height(10.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable { onOpenPreview(preview) },
                    ) {
                        Icon(
                            if (preview is PreviewRef.Asset && preview.kind == PreviewKind.IMAGE) {
                                Icons.Outlined.Image
                            } else {
                                Icons.Outlined.Language
                            },
                            contentDescription = null,
                            tint = ClayAccent,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(Modifier.width(7.dp))
                        Text(preview.title, color = ClayAccent, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolStatusIcon(status: ToolStatus) {
    val (icon, color) = when (status) {
        ToolStatus.PENDING -> Icons.Outlined.Pending to ClayTextSubtle
        ToolStatus.RUNNING -> Icons.Outlined.HourglassTop to ClayAccent
        ToolStatus.DONE -> Icons.Outlined.CheckCircle to ClayAccent
        ToolStatus.FAILED -> Icons.Outlined.ErrorOutline to ClayError
        ToolStatus.DENIED -> Icons.Outlined.Block to ClayWarning
    }
    Icon(icon, contentDescription = status.name.lowercase(), tint = color, modifier = Modifier.size(18.dp))
}

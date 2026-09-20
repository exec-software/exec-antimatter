package co.antimatter.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import co.antimatter.app.domain.AccessMode
import co.antimatter.app.domain.AntimatterUiState
import co.antimatter.app.domain.ConnectionPhase
import co.antimatter.app.domain.PreviewRef
import co.antimatter.app.domain.ToolActivity
import co.antimatter.app.ui.components.ChatComposer
import co.antimatter.app.ui.components.Transcript
import co.antimatter.app.ui.theme.ClayAccent
import co.antimatter.app.ui.theme.ClayError
import co.antimatter.app.ui.theme.ClayPage
import co.antimatter.app.ui.theme.ClaySurface
import co.antimatter.app.ui.theme.ClayText
import co.antimatter.app.ui.theme.ClayTextMuted
import co.antimatter.app.ui.theme.ClayTextSubtle

@androidx.compose.material3.ExperimentalMaterial3Api
@Composable
fun ChatScreen(
    state: AntimatterUiState,
    onOpenDrawer: () -> Unit,
    onDraftChange: (String) -> Unit,
    onAttach: () -> Unit,
    onAccess: () -> Unit,
    onModel: () -> Unit,
    onVoice: () -> Unit,
    onSend: () -> Unit,
    onSteer: () -> Unit,
    onStop: () -> Unit,
    onMore: () -> Unit,
    onResolveApproval: (ToolActivity, Boolean) -> Unit,
    onOpenPreview: (PreviewRef) -> Unit,
    modifier: Modifier = Modifier,
) {
    val conversation = state.activeConversation
    Column(modifier = modifier.fillMaxSize()) {
        TopAppBar(
            title = {
                Column {
                    Text(
                        conversation?.title ?: "Antimatter",
                        color = ClayText,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    WorkspaceStatus(
                        name = state.activeWorkspace?.name ?: "No workspace",
                        phase = state.activeWorkspace?.phase ?: ConnectionPhase.OFFLINE,
                        preview = state.activeWorkspace?.isPreview == true,
                    )
                }
            },
            navigationIcon = {
                IconButton(onClick = onOpenDrawer) {
                    Icon(Icons.Outlined.Menu, contentDescription = "Open navigation", tint = ClayTextMuted)
                }
            },
            actions = {
                IconButton(onClick = onMore) {
                    Icon(Icons.Outlined.MoreHoriz, contentDescription = "Conversation options", tint = ClayTextMuted)
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = ClaySurface),
        )

        Transcript(
            conversation = conversation,
            isStreaming = state.isStreaming,
            onResolveApproval = onResolveApproval,
            onOpenPreview = onOpenPreview,
            modifier = Modifier.weight(1f),
        )

        ChatComposer(
            text = state.draft.text,
            accessMode = conversation?.accessMode ?: AccessMode.ASK,
            model = state.activeModel,
            workspace = state.activeWorkspace,
            isStreaming = state.isStreaming,
            canSend = state.canSend,
            canSteer = state.canSteer,
            onTextChange = onDraftChange,
            onAttach = onAttach,
            onAccess = onAccess,
            onModel = onModel,
            onVoice = onVoice,
            onSend = onSend,
            onSteer = onSteer,
            onStop = onStop,
        )
    }
}

@Composable
private fun WorkspaceStatus(name: String, phase: ConnectionPhase, preview: Boolean) {
    val color = when (phase) {
        ConnectionPhase.ONLINE -> ClayAccent
        ConnectionPhase.ERROR -> ClayError
        ConnectionPhase.CONNECTING -> MaterialTheme.colorScheme.primary
        ConnectionPhase.OFFLINE -> ClayTextSubtle
    }
    val phaseLabel = when (phase) {
        ConnectionPhase.ONLINE -> "Online"
        ConnectionPhase.ERROR -> "Connection error"
        ConnectionPhase.CONNECTING -> "Connecting"
        ConnectionPhase.OFFLINE -> "Offline"
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.semantics { stateDescription = phaseLabel },
    ) {
        Surface(shape = androidx.compose.foundation.shape.CircleShape, color = color, modifier = Modifier.size(7.dp)) {}
        Spacer(Modifier.width(6.dp))
        Text(
            if (preview) "$name · Preview · $phaseLabel" else "$name · $phaseLabel",
            color = ClayTextMuted,
            style = MaterialTheme.typography.labelMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

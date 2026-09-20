package co.antimatter.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import co.antimatter.app.domain.AntimatterUiState
import co.antimatter.app.domain.ConnectionPhase
import co.antimatter.app.domain.RemoteWorkspace
import co.antimatter.app.ui.theme.ClayAccent
import co.antimatter.app.ui.theme.ClayBorder
import co.antimatter.app.ui.theme.ClayError
import co.antimatter.app.ui.theme.ClayPrimary
import co.antimatter.app.ui.theme.ClayRaised
import co.antimatter.app.ui.theme.ClaySurface
import co.antimatter.app.ui.theme.ClaySurfaceAlt
import co.antimatter.app.ui.theme.ClayText
import co.antimatter.app.ui.theme.ClayTextMuted
import co.antimatter.app.ui.theme.ClayTextSubtle
import co.antimatter.app.ui.theme.ClayWarning

@androidx.compose.material3.ExperimentalMaterial3Api
@Composable
fun WorkspacesScreen(
    state: AntimatterUiState,
    onOpenDrawer: () -> Unit,
    onAdd: () -> Unit,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text("Remote workspaces", color = ClayText) },
            navigationIcon = {
                IconButton(onClick = onOpenDrawer) {
                    Icon(Icons.Outlined.Menu, contentDescription = "Open navigation", tint = ClayTextMuted)
                }
            },
            actions = {
                IconButton(onClick = onAdd) {
                    Icon(Icons.Outlined.Add, contentDescription = "Add workspace", tint = ClayPrimary)
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = ClaySurface),
        )

        if (state.workspaces.isEmpty()) {
            Column(
                modifier = Modifier.weight(1f).fillMaxWidth().padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Icon(Icons.Outlined.Dns, contentDescription = null, tint = ClayTextSubtle, modifier = Modifier.size(48.dp))
                Spacer(Modifier.height(16.dp))
                Text("Your workspaces, anywhere", color = ClayText, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                Text(
                    "Pair this phone with Antimatter on a trusted computer to use its models, projects, tools, and running tasks.",
                    color = ClayTextMuted,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Spacer(Modifier.height(20.dp))
                Button(
                    onClick = onAdd,
                    colors = ButtonDefaults.buttonColors(containerColor = ClayPrimary, contentColor = Color.Black),
                ) {
                    Icon(Icons.Outlined.Add, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text("Add workspace")
                }
            }
        } else {
            Text(
                "A workspace keeps inference, credentials, files, and tools on the host. The phone receives only the public catalog and authorized events.",
                color = ClayTextMuted,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(16.dp),
            )
            LazyColumn(
                modifier = Modifier.weight(1f),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(state.workspaces, key = { it.id }) { workspace ->
                    WorkspaceCard(
                        workspace = workspace,
                        selected = workspace.id == state.activeWorkspaceId,
                        onSelect = { onSelect(workspace.id) },
                    )
                }
            }
        }
    }
}

@Composable
private fun WorkspaceCard(workspace: RemoteWorkspace, selected: Boolean, onSelect: () -> Unit) {
    val statusColor = when (workspace.phase) {
        ConnectionPhase.ONLINE -> ClayAccent
        ConnectionPhase.CONNECTING -> ClayWarning
        ConnectionPhase.ERROR -> ClayError
        ConnectionPhase.OFFLINE -> ClayTextSubtle
    }
    val statusLabel = when (workspace.phase) {
        ConnectionPhase.ONLINE -> "Online"
        ConnectionPhase.CONNECTING -> "Connecting"
        ConnectionPhase.ERROR -> "Error"
        ConnectionPhase.OFFLINE -> "Offline"
    }
    Surface(
        onClick = onSelect,
        color = ClayRaised,
        contentColor = ClayText,
        shape = MaterialTheme.shapes.medium,
        border = BorderStroke(1.dp, if (selected) ClayPrimary else ClayBorder),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(modifier = Modifier.padding(16.dp), verticalAlignment = Alignment.Top) {
            Surface(shape = CircleShape, color = statusColor, modifier = Modifier.padding(top = 6.dp).size(9.dp)) {}
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(workspace.name, color = ClayText, style = MaterialTheme.typography.titleMedium)
                    if (workspace.isPreview) {
                        Spacer(Modifier.width(8.dp))
                        Text("PREVIEW", color = ClayPrimary, style = MaterialTheme.typography.labelMedium)
                    }
                    Spacer(Modifier.width(8.dp))
                    Text(statusLabel, color = statusColor, style = MaterialTheme.typography.labelMedium)
                }
                Spacer(Modifier.height(3.dp))
                Text(
                    workspace.baseUrl,
                    color = ClayTextMuted,
                    style = MaterialTheme.typography.labelMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(8.dp))
                Text(workspace.detail, color = ClayTextMuted, style = MaterialTheme.typography.bodyMedium)
            }
            if (selected) {
                Icon(Icons.Outlined.Check, contentDescription = "Selected workspace", tint = ClayPrimary)
            }
        }
    }
}

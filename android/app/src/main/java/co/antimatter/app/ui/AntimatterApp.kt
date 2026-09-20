package co.antimatter.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import co.antimatter.app.BuildConfig
import co.antimatter.app.domain.AccessMode
import co.antimatter.app.domain.AppDestination
import co.antimatter.app.ui.components.AppDrawer
import co.antimatter.app.ui.screens.ChatScreen
import co.antimatter.app.ui.screens.ModelsScreen
import co.antimatter.app.ui.screens.PreviewScreen
import co.antimatter.app.ui.screens.SettingsScreen
import co.antimatter.app.ui.screens.WorkspacesScreen
import co.antimatter.app.ui.theme.ClayPage
import co.antimatter.app.ui.theme.ClayPrimary
import co.antimatter.app.ui.theme.ClayRaised
import co.antimatter.app.ui.theme.ClaySurface
import co.antimatter.app.ui.theme.ClaySurfaceAlt
import co.antimatter.app.ui.theme.ClayText
import co.antimatter.app.ui.theme.ClayTextMuted
import co.antimatter.app.ui.theme.ClayTextSubtle
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AntimatterApp(viewModel: AntimatterViewModel = viewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current

    fun closeDrawer() {
        scope.launch { drawerState.close() }
    }

    LaunchedEffect(state.notice) {
        state.notice?.let { message ->
            snackbar.showSnackbar(message)
            viewModel.dismissNotice()
        }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            AppDrawer(
                state = state,
                onNewChat = {
                    viewModel.newChat()
                    closeDrawer()
                },
                onNavigate = {
                    viewModel.navigate(it)
                    closeDrawer()
                },
                onSelectConversation = {
                    viewModel.selectConversation(it)
                    closeDrawer()
                },
                onSearch = viewModel::updateSearch,
            )
        },
    ) {
        Scaffold(
            containerColor = ClayPage,
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            snackbarHost = { SnackbarHost(snackbar) },
        ) { padding ->
            Box(modifier = Modifier.padding(padding)) {
                when (state.destination) {
                    AppDestination.CHAT -> ChatScreen(
                        state = state,
                        onOpenDrawer = { scope.launch { drawerState.open() } },
                        onDraftChange = viewModel::updateDraft,
                        onAttach = { viewModel.notify("Attachments will use Android's document picker in the next slice.") },
                        onAccess = { viewModel.showAccessPicker(true) },
                        onModel = { viewModel.showModelPicker(true) },
                        onVoice = { viewModel.notify("Voice input is not enabled yet.") },
                        onSend = viewModel::send,
                        onSteer = viewModel::submitSteer,
                        onStop = viewModel::stopTurn,
                        onMore = { viewModel.notify("Conversation actions are coming with synchronized thread storage.") },
                        onResolveApproval = viewModel::resolveApproval,
                        onOpenPreview = viewModel::openPreview,
                    )

                    AppDestination.MODELS -> ModelsScreen(
                        state = state,
                        selectionMode = state.modelPickerOpen,
                        onOpenDrawer = { scope.launch { drawerState.open() } },
                        onBack = { viewModel.showModelPicker(false) },
                        onSelectModel = viewModel::selectModel,
                    )

                    AppDestination.WORKSPACES -> WorkspacesScreen(
                        state = state,
                        onOpenDrawer = { scope.launch { drawerState.open() } },
                        onAdd = { viewModel.showWorkspaceEditor(true) },
                        onSelect = viewModel::selectWorkspace,
                    )

                    AppDestination.SETTINGS -> SettingsScreen(
                        versionName = BuildConfig.VERSION_NAME,
                        onOpenDrawer = { scope.launch { drawerState.open() } },
                        onUnavailable = viewModel::notify,
                    )

                    AppDestination.PREVIEW -> PreviewScreen(
                        preview = state.openPreview,
                        onBack = viewModel::closePreview,
                    )
                }
            }
        }
    }

    BackHandler(enabled = state.modelPickerOpen) {
        viewModel.showModelPicker(false)
    }
    BackHandler(enabled = state.destination == AppDestination.PREVIEW) {
        viewModel.closePreview()
    }

    if (state.accessPickerOpen) {
        AccessSheet(
            selected = state.activeConversation?.accessMode ?: AccessMode.ASK,
            onSelect = viewModel::selectAccessMode,
            onDismiss = { viewModel.showAccessPicker(false) },
        )
    }

    if (state.workspaceEditorOpen) {
        WorkspacePairingSheet(
            onPaste = {
                val pairingCode = clipboard.getText()?.text
                if (pairingCode.isNullOrBlank()) {
                    viewModel.notify("Copy the private pairing code from Antimatter on your computer first.")
                } else if (viewModel.pairWorkspace(pairingCode)) {
                    // The code contains a live one-time bearer. Remove the phone-side clipboard
                    // copy as soon as the app has accepted it for exchange.
                    clipboard.setText(AnnotatedString(""))
                }
            },
            onDismiss = { viewModel.showWorkspaceEditor(false) },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AccessSheet(
    selected: AccessMode,
    onSelect: (AccessMode) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = ClayRaised,
        contentColor = ClayText,
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(bottom = 24.dp)) {
            Text(
                "Workspace access",
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 10.dp),
            )
            Text(
                "The remote host enforces this mode. Mobile cannot grant itself more authority.",
                color = ClayTextMuted,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
            AccessMode.entries.forEach { mode ->
                val (icon, detail) = when (mode) {
                    AccessMode.READ -> Icons.Outlined.Visibility to "Read the workspace without changing it"
                    AccessMode.ASK -> Icons.Outlined.Security to "Ask before writes and commands"
                    AccessMode.FULL -> Icons.Outlined.Lock to "Allow project changes; host safeguards still apply"
                }
                ListItem(
                    headlineContent = { Text(mode.label) },
                    supportingContent = { Text(detail, color = ClayTextSubtle) },
                    leadingContent = { Icon(icon, contentDescription = null, tint = ClayTextMuted) },
                    trailingContent = { RadioButton(selected = selected == mode, onClick = { onSelect(mode) }) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.fillMaxWidth().clickable { onSelect(mode) },
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun WorkspacePairingSheet(
    onPaste: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = ClayRaised,
        contentColor = ClayText,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().imePadding().padding(horizontal = 20.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Pair a computer", style = MaterialTheme.typography.titleLarge)
            Text(
                "On the computer, open Remote connections and explicitly copy its private, short-lived pairing code. Paste it here—do not open it with a camera, browser, or another app. The one-time secret is consumed immediately and the device credential is encrypted with Android Keystore.",
                color = ClayTextMuted,
                style = MaterialTheme.typography.bodyMedium,
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text("Cancel", color = ClayTextMuted) }
                Spacer(Modifier.width(8.dp))
                Button(
                    onClick = onPaste,
                    colors = ButtonDefaults.buttonColors(containerColor = ClayPrimary, contentColor = Color.Black),
                ) {
                    Icon(Icons.Outlined.ContentPaste, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Paste and pair")
                }
            }
            Spacer(Modifier.height(18.dp))
        }
    }
}

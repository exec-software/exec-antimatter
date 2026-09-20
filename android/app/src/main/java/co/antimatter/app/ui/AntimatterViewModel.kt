package co.antimatter.app.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import co.antimatter.app.BuildConfig
import co.antimatter.app.data.PreviewData
import co.antimatter.app.domain.AccessMode
import co.antimatter.app.domain.ActiveTurn
import co.antimatter.app.domain.AntimatterUiState
import co.antimatter.app.domain.AppDestination
import co.antimatter.app.domain.ChatMessage
import co.antimatter.app.domain.ConnectionPhase
import co.antimatter.app.domain.Conversation
import co.antimatter.app.domain.MessageRole
import co.antimatter.app.domain.ModelKey
import co.antimatter.app.domain.PreviewRef
import co.antimatter.app.domain.RemoteHost
import co.antimatter.app.domain.ThreadKey
import co.antimatter.app.domain.ToolActivity
import co.antimatter.app.domain.ToolStatus
import co.antimatter.app.domain.WorkspaceCapability
import co.antimatter.app.domain.newConversation
import co.antimatter.app.remote.ApprovalDecision
import co.antimatter.app.remote.CursorDisposition
import co.antimatter.app.remote.CommandReceipt
import co.antimatter.app.remote.EventCursor
import co.antimatter.app.remote.PairingOffer
import co.antimatter.app.remote.PairingRequest
import co.antimatter.app.remote.RemoteWorkspaceException
import co.antimatter.app.remote.RemoteWorkspaceGateway
import co.antimatter.app.remote.StoredHostCredential
import co.antimatter.app.remote.WorkspaceCommand
import co.antimatter.app.remote.WorkspaceCredentialStore
import co.antimatter.app.remote.WorkspaceEvent
import co.antimatter.app.remote.WorkspaceEventEnvelope
import co.antimatter.app.remote.WorkspaceSnapshot
import co.antimatter.app.remote.WorkspaceStreamFrame
import co.antimatter.app.remote.classifyCursor
import co.antimatter.app.remote.shouldApplyNetworkSnapshot
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class AntimatterViewModel(
    initialState: AntimatterUiState = if (BuildConfig.DEBUG) PreviewData.state() else disconnectedState(),
    private val gateway: RemoteWorkspaceGateway? = null,
    private val credentialStore: WorkspaceCredentialStore? = null,
    private val deviceName: String = "Android device",
    private val clientVersion: String = BuildConfig.VERSION_NAME,
) : ViewModel() {
    private val _state = MutableStateFlow(initialState)
    val state: StateFlow<AntimatterUiState> = _state.asStateFlow()
    private val previewTurns = mutableMapOf<ThreadKey, Job>()
    private val eventJobs = mutableMapOf<String, Job>()
    private val eventCursors = mutableMapOf<String, EventCursor>()
    private val pairingAttempts = PairingAttemptGate()

    init {
        if (gateway != null && credentialStore != null) restorePairedHosts()
    }

    fun navigate(destination: AppDestination) {
        _state.update { it.copy(destination = destination, modelPickerOpen = false, openPreview = null) }
    }

    fun updateSearch(search: String) {
        _state.update { it.copy(search = search) }
    }

    fun updateDraft(text: String) {
        _state.update { state ->
            val thread = state.activeConversationKey ?: return@update state
            state.copy(drafts = state.drafts + (thread to state.draft.copy(text = text)))
        }
    }

    fun newChat() {
        val state = _state.value
        val host = state.workspaces.firstOrNull { it.id == state.activeWorkspaceId }
        if (gateway == null || host == null || host.isPreview) {
            addLocalConversation(state.activeWorkspaceId)
            return
        }
        val project = state.projects.firstOrNull { it.hostId == host.id && it.id == state.activeProjectId }
            ?: state.projects.firstOrNull { it.hostId == host.id && it.isDefault }
            ?: state.projects.firstOrNull { it.hostId == host.id }
        if (project == null) {
            notify("This host has no available project.")
            return
        }
        val model = state.models.firstOrNull { it.workspaceId == host.id }?.key
        createRemoteConversation(host.id, project.id, model)
    }

    private fun createRemoteConversation(hostId: String, projectId: String, model: ModelKey?) {
        val remote = gateway ?: return
        val clientThreadId = UUID.randomUUID().toString()
        viewModelScope.launch {
            val receipt = sendRemoteCommand(remote,
                WorkspaceCommand.CreateThread(
                    hostId = hostId,
                    projectId = projectId,
                    commandId = UUID.randomUUID().toString(),
                    clientThreadId = clientThreadId,
                    model = model,
                ),
            ).getOrElse { error ->
                notify(error.message ?: "The host could not create a conversation.")
                return@launch
            }
            val threadId = receipt.threadId
            if (threadId == null || receipt.clientThreadId != clientThreadId) {
                notify("The host returned an invalid conversation receipt. Refresh the workspace before retrying.")
                refreshHost(hostId).getOrNull()
                return@launch
            }
            val requestedAt = eventCursors[hostId]
            val snapshot = remote.snapshot(hostId, threadId).getOrElse { error ->
                notify(error.message ?: "The host created the conversation, but its snapshot could not be loaded.")
                refreshHost(hostId).getOrNull()
                return@launch
            }
            if (!applySnapshot(snapshot, makeActive = true, requestedAt = requestedAt)) {
                refreshHost(hostId, threadId, makeActive = true).getOrNull()
            }
        }
    }

    private fun addLocalConversation(hostId: String?) {
        _state.update { state ->
            val project = state.projects.firstOrNull { it.hostId == hostId && it.id == state.activeProjectId }
            val conversation = newConversation(
                workspaceId = hostId,
                model = state.models.firstOrNull { it.workspaceId == hostId }?.key,
                project = project?.name ?: "Inbox",
                projectId = project?.id,
            )
            state.copy(
                destination = AppDestination.CHAT,
                conversations = listOf(conversation) + state.conversations,
                activeConversationKey = conversation.threadKey,
            )
        }
    }

    fun selectConversation(key: ThreadKey) {
        val selected = _state.value.conversations.firstOrNull { it.threadKey == key } ?: return
        _state.update { state ->
            state.copy(
                destination = AppDestination.CHAT,
                activeConversationKey = key,
                activeWorkspaceId = selected.hostId ?: selected.workspaceId ?: state.activeWorkspaceId,
                activeProjectId = selected.projectId ?: state.activeProjectId,
            )
        }
        val hostId = selected.hostId ?: selected.workspaceId
        val projectId = selected.projectId
        if (gateway != null && hostId != null && projectId != null && !(_state.value.activeWorkspace?.isPreview ?: false)) {
            loadThread(hostId, projectId, selected.id, quiet = true)
        }
    }

    fun togglePinned(key: ThreadKey) {
        val conversation = _state.value.conversations.firstOrNull { it.threadKey == key } ?: return
        val hostId = conversation.hostId ?: conversation.workspaceId
        val projectId = conversation.projectId
        if (gateway == null || hostId == null || projectId == null || conversation.revision == null) {
            _state.update { state ->
                state.copy(conversations = state.conversations.map {
                    if (it.threadKey == key) it.copy(pinned = !it.pinned) else it
                })
            }
            return
        }
        viewModelScope.launch {
            val receipt = sendRemoteCommand(gateway,
                WorkspaceCommand.SetThreadPinned(
                    hostId,
                    projectId,
                    UUID.randomUUID().toString(),
                    conversation.id,
                    conversation.revision,
                    !conversation.pinned,
                ),
            ).getOrElse { error ->
                notify(error.message ?: "The host could not update this conversation.")
                return@launch
            }
            _state.update { state ->
                state.copy(conversations = state.conversations.map {
                    if (it.threadKey == key) {
                        it.copy(pinned = !conversation.pinned, revision = receipt.revision ?: it.revision)
                    } else it
                })
            }
        }
    }

    fun showModelPicker(show: Boolean) {
        _state.update { state ->
            state.copy(
                modelPickerOpen = show,
                destination = if (show) AppDestination.MODELS else AppDestination.CHAT,
                activeWorkspaceId = if (show) {
                    state.activeConversation?.hostId ?: state.activeConversation?.workspaceId ?: state.activeWorkspaceId
                } else state.activeWorkspaceId,
            )
        }
    }

    fun selectModel(key: ModelKey) {
        val state = _state.value
        val catalogHostId = if (state.modelPickerOpen) {
            state.activeConversation?.hostId ?: state.activeConversation?.workspaceId ?: state.activeWorkspaceId
        } else state.activeWorkspaceId
        val model = state.models.firstOrNull { it.workspaceId == catalogHostId && it.key == key } ?: return
        val active = state.activeConversation
        if (active != null && state.activeTurns.containsKey(active.threadKey)) {
            notify("Stop the active turn before changing models.")
            return
        }

        val activeHostId = active?.hostId ?: active?.workspaceId
        val remote = gateway
        val targetHost = state.workspaces.firstOrNull { it.id == model.workspaceId }
        if (targetHost == null) {
            notify("The host for this model is no longer available. Refresh your workspaces and try again.")
            return
        }
        if (remote == null || targetHost.isPreview) {
            selectLocalModel(model.workspaceId, key)
            return
        }

        if (active != null && activeHostId == model.workspaceId) {
            val projectId = active.projectId
            val revision = active.revision
            if (projectId == null || revision == null) {
                notify("Refreshing this conversation before changing its model.")
                loadThread(model.workspaceId, projectId, active.id, quiet = true)
                return
            }
            viewModelScope.launch {
                sendRemoteCommand(remote,
                    WorkspaceCommand.SetThreadModel(
                        hostId = model.workspaceId,
                        projectId = projectId,
                        commandId = UUID.randomUUID().toString(),
                        threadId = active.id,
                        expectedRevision = revision,
                        model = key,
                    ),
                ).getOrElse { error ->
                    notify(error.message ?: "The host could not change this conversation's model.")
                    refreshHost(model.workspaceId, active.id).getOrNull()
                    return@launch
                }
                val refreshed = refreshHost(model.workspaceId, active.id)
                if (refreshed.isFailure) {
                    notify(refreshed.exceptionOrNull()?.message ?: "The model changed, but the conversation could not be refreshed.")
                    return@launch
                }
                _state.update { current ->
                    current.copy(
                        modelPickerOpen = false,
                        destination = if (current.modelPickerOpen) AppDestination.CHAT else current.destination,
                    )
                }
            }
            return
        }

        val project = state.projects.firstOrNull { it.hostId == model.workspaceId && it.isDefault }
            ?: state.projects.firstOrNull { it.hostId == model.workspaceId }
        if (project == null) {
            notify("This host has no available project.")
            return
        }
        createRemoteConversation(model.workspaceId, project.id, key)
    }

    private fun selectLocalModel(hostId: String, key: ModelKey) {
        _state.update { state ->
            val active = state.activeConversation
            if ((active?.hostId ?: active?.workspaceId) == hostId && active != null) {
                state.copy(
                    modelPickerOpen = false,
                    destination = if (state.modelPickerOpen) AppDestination.CHAT else state.destination,
                    conversations = state.conversations.map {
                        if (it.threadKey == active.threadKey) it.copy(model = key) else it
                    },
                )
            } else {
                val project = state.projects.firstOrNull { it.hostId == hostId && it.isDefault }
                    ?: state.projects.firstOrNull { it.hostId == hostId }
                val conversation = newConversation(
                    workspaceId = hostId,
                    model = key,
                    project = project?.name ?: "Inbox",
                    projectId = project?.id,
                )
                state.copy(
                    modelPickerOpen = false,
                    destination = AppDestination.CHAT,
                    activeWorkspaceId = hostId,
                    activeProjectId = project?.id,
                    activeConversationKey = conversation.threadKey,
                    conversations = listOf(conversation) + state.conversations,
                )
            }
        }
    }

    fun showAccessPicker(show: Boolean) {
        _state.update { it.copy(accessPickerOpen = show) }
    }

    fun selectAccessMode(mode: AccessMode) {
        _state.update { state ->
            val thread = state.activeConversationKey ?: return@update state
            state.copy(
                accessPickerOpen = false,
                conversations = state.conversations.map {
                    if (it.threadKey == thread) it.copy(accessMode = mode) else it
                },
            )
        }
    }

    fun showWorkspaceEditor(show: Boolean) {
        _state.update { it.copy(workspaceEditorOpen = show) }
    }

    /** Accepts a transient scanned-or-pasted code; it is never copied into UI state. */
    fun pairWorkspace(rawPairingCode: String): Boolean {
        val remote = gateway
        if (remote == null) {
            notify("Remote transport is unavailable in this process.")
            return false
        }
        val attemptId = pairingAttempts.tryStart()
        if (attemptId == null) {
            notify("A computer is already being paired. Wait for it to finish before trying another code.")
            return false
        }
        val offer = PairingOffer.parse(rawPairingCode).getOrElse { error ->
            pairingAttempts.finish(attemptId)
            notify(error.message ?: "That pairing code is invalid.")
            return false
        }
        _state.update { state ->
            val pending = RemoteHost(
                id = offer.hostId,
                name = offer.hostId,
                baseUrl = offer.endpoint.baseUrl,
                phase = ConnectionPhase.CONNECTING,
                detail = "Pairing…",
            )
            state.copy(
                workspaceEditorOpen = false,
                activeWorkspaceId = offer.hostId,
                workspaces = state.workspaces.filterNot { it.id == offer.hostId } + pending,
            )
        }
        viewModelScope.launch {
            try {
                val paired = remote.pair(
                    offer,
                    PairingRequest(
                        deviceName = deviceName.take(80),
                        clientVersion = clientVersion.take(80),
                        requestedCapabilities = WorkspaceCapability.entries.toSet(),
                    ),
                ).getOrElse { error ->
                    markHostError(offer.hostId, error.message ?: "Pairing failed.")
                    return@launch
                }
                val requestedAt = eventCursors[paired.host.id]
                val snapshot = remote.snapshot(paired.host.id).getOrElse { error ->
                    markHostError(paired.host.id, error.message ?: "The paired host could not be loaded.")
                    return@launch
                }
                applySnapshot(snapshot, makeActive = true, requestedAt = requestedAt)
                startEventPolling(snapshot.host.id)
                notify("Paired with ${snapshot.host.name}.")
            } finally {
                pairingAttempts.finish(attemptId)
            }
        }
        return true
    }

    fun selectWorkspace(id: String) {
        val state = _state.value
        if (state.workspaces.none { it.id == id }) return
        val existing = state.conversations
            .filter { (it.hostId ?: it.workspaceId) == id }
            .maxByOrNull { it.updatedAtMillis }
        val defaultProject = state.projects.firstOrNull { it.hostId == id && it.isDefault }
            ?: state.projects.firstOrNull { it.hostId == id }
        if (existing == null && (gateway == null || state.workspaces.first { it.id == id }.isPreview)) {
            val conversation = newConversation(
                workspaceId = id,
                model = state.models.firstOrNull { it.workspaceId == id }?.key,
                project = defaultProject?.name ?: "Inbox",
                projectId = defaultProject?.id,
            )
            _state.update {
                it.copy(
                    activeWorkspaceId = id,
                    activeProjectId = defaultProject?.id,
                    activeConversationKey = conversation.threadKey,
                    conversations = listOf(conversation) + it.conversations,
                )
            }
            return
        }
        _state.update {
            it.copy(
                activeWorkspaceId = id,
                activeProjectId = existing?.projectId ?: defaultProject?.id,
                activeConversationKey = existing?.threadKey,
            )
        }
        if (existing != null) selectConversation(existing.threadKey)
    }

    fun resolveApproval(activity: ToolActivity, approved: Boolean) {
        val approvalId = activity.approvalId
        if (!activity.awaitingApproval || approvalId.isNullOrBlank()) {
            notify("This approval is no longer active.")
            return
        }
        val state = _state.value
        val conversation = state.activeConversation ?: return
        val host = state.activeWorkspace ?: return
        if (gateway == null || host.isPreview || conversation.projectId == null) {
            settleApprovalLocally(conversation.threadKey, activity, approved)
            return
        }
        viewModelScope.launch {
            sendRemoteCommand(gateway,
                WorkspaceCommand.ResolveApproval(
                    host.id,
                    conversation.projectId,
                    UUID.randomUUID().toString(),
                    conversation.id,
                    activity.requestId,
                    approvalId,
                    if (approved) ApprovalDecision.ALLOW_ONCE else ApprovalDecision.DECLINE,
                ),
            ).getOrElse { error ->
                notify(error.message ?: "The approval decision was not delivered.")
                return@launch
            }
            settleApprovalLocally(conversation.threadKey, activity, approved)
        }
    }

    private fun settleApprovalLocally(threadKey: ThreadKey, activity: ToolActivity, approved: Boolean) {
        _state.update { state ->
            state.copy(
                notice = if (approved) "Approval sent. The host still enforces its access ceiling." else "Action declined.",
                conversations = state.conversations.map { conversation ->
                    if (conversation.threadKey != threadKey) return@map conversation
                    conversation.copy(messages = conversation.messages.map { message ->
                        message.copy(tools = message.tools.map { candidate ->
                            if (candidate.approvalId == activity.approvalId && candidate.requestId == activity.requestId) {
                                candidate.copy(
                                    awaitingApproval = false,
                                    status = if (approved) ToolStatus.PENDING else ToolStatus.DENIED,
                                )
                            } else candidate
                        })
                    })
                },
            )
        }
    }

    fun openPreview(preview: PreviewRef) {
        _state.update { it.copy(destination = AppDestination.PREVIEW, openPreview = preview) }
    }

    fun closePreview() {
        _state.update { it.copy(destination = AppDestination.CHAT, openPreview = null) }
    }

    fun dismissNotice() {
        _state.update { it.copy(notice = null) }
    }

    fun notify(message: String) {
        _state.update { it.copy(notice = message) }
    }

    fun send() {
        val snapshot = _state.value
        if (snapshot.activeTurn != null) {
            notify("A turn is already active in this conversation.")
            return
        }
        if (!snapshot.canSend) {
            notify(
                when {
                    snapshot.activeWorkspace == null -> "Connect a remote workspace before sending."
                    snapshot.activeWorkspace?.phase != ConnectionPhase.ONLINE -> "This workspace is offline."
                    WorkspaceCapability.CHAT !in snapshot.activeWorkspace?.capabilities.orEmpty() -> "This workspace does not offer chat."
                    snapshot.activeModel == null -> "Choose an available model for this workspace before sending."
                    else -> "Write a message first."
                },
            )
            return
        }

        val conversation = snapshot.activeConversation ?: return
        val threadKey = conversation.threadKey
        val host = snapshot.activeWorkspace ?: return
        val text = snapshot.draft.text.trim()
        val now = System.currentTimeMillis()
        val userMessage = ChatMessage(
            id = UUID.randomUUID().toString(),
            role = MessageRole.USER,
            content = text,
            createdAtMillis = now,
            attachments = snapshot.draft.attachments,
        )
        val active = ActiveTurn(
            workspaceId = host.id,
            threadId = conversation.id,
            requestId = UUID.randomUUID().toString(),
            responseMessageId = UUID.randomUUID().toString(),
            projectId = conversation.projectId,
            startedAtMillis = now,
        )
        _state.update { state ->
            state.copy(
                drafts = state.drafts + (threadKey to state.draft.copy(text = "", attachments = emptyList())),
                activeTurns = state.activeTurns + (threadKey to active),
                conversations = state.conversations.map {
                    if (it.threadKey == threadKey) it.copy(
                        title = if (it.messages.isEmpty()) text.take(48) else it.title,
                        updatedAtMillis = now,
                        messages = it.messages + userMessage,
                    ) else it
                },
            )
        }

        if (host.isPreview || gateway == null) {
            answerPreview(conversation, active)
            return
        }
        val projectId = conversation.projectId
        val model = conversation.model
        val revision = conversation.revision
        if (projectId == null || model == null || revision == null) {
            failLocalTurn(threadKey, active, "This conversation is missing remote routing information.")
            return
        }
        val assetIds = userMessage.attachments.mapNotNull { it.assetId }
        if (assetIds.size != userMessage.attachments.size) {
            failLocalTurn(threadKey, active, "One or more attachments have not finished uploading.")
            return
        }
        viewModelScope.launch {
            sendRemoteCommand(gateway,
                WorkspaceCommand.StartTurn(
                    hostId = host.id,
                    projectId = projectId,
                    commandId = UUID.randomUUID().toString(),
                    threadId = conversation.id,
                    requestId = active.requestId,
                    userMessageId = userMessage.id,
                    responseMessageId = active.responseMessageId,
                    expectedRevision = revision,
                    model = model,
                    content = text,
                    attachmentIds = assetIds,
                    accessMode = conversation.accessMode,
                ),
            ).getOrElse { error ->
                failLocalTurn(threadKey, active, error.message ?: "The remote turn could not be started.")
                refreshHost(host.id, conversation.id).getOrNull()
                return@launch
            }
        }
    }

    private fun answerPreview(conversation: Conversation, active: ActiveTurn) {
        val threadKey = conversation.threadKey
        previewTurns[threadKey] = viewModelScope.launch {
            try {
                delay(650)
                val response = ChatMessage(
                    id = active.responseMessageId,
                    role = MessageRole.ASSISTANT,
                    content = "This is the local UI preview. A paired host streams the real answer through the resumable remote protocol.",
                    createdAtMillis = System.currentTimeMillis(),
                    model = conversation.model,
                    sourceName = "UI Preview",
                )
                _state.update { state ->
                    if (state.activeTurns[threadKey]?.requestId != active.requestId) return@update state
                    state.copy(
                        activeTurns = state.activeTurns - threadKey,
                        conversations = state.conversations.map {
                            if (it.threadKey == threadKey) it.copy(messages = it.messages + response) else it
                        },
                    )
                }
            } finally {
                val finishingJob = coroutineContext[Job]
                if (previewTurns[threadKey] === finishingJob) previewTurns.remove(threadKey)
            }
        }
    }

    fun stopTurn() {
        val state = _state.value
        val active = state.activeTurn ?: return
        val threadKey = ThreadKey(active.workspaceId, active.threadId)
        previewTurns.remove(threadKey)?.let { job ->
            job.cancel()
            _state.update { it.copy(activeTurns = it.activeTurns - threadKey, notice = "Turn stopped.") }
            return
        }
        val conversation = state.activeConversation ?: return
        val host = state.activeWorkspace ?: return
        val projectId = conversation.projectId
        if (gateway == null || host.isPreview || projectId == null) {
            _state.update { it.copy(activeTurns = it.activeTurns - threadKey, notice = "Turn stopped.") }
            return
        }
        _state.update { current ->
            current.copy(activeTurns = current.activeTurns + (threadKey to active.copy(cancellationRequested = true)))
        }
        viewModelScope.launch {
            sendRemoteCommand(gateway,
                WorkspaceCommand.CancelTurn(
                    host.id,
                    projectId,
                    UUID.randomUUID().toString(),
                    conversation.id,
                    active.requestId,
                ),
            ).getOrElse { error ->
                _state.update { current ->
                    current.copy(
                        activeTurns = current.activeTurns + (threadKey to active),
                        notice = error.message ?: "The cancellation request was not delivered.",
                    )
                }
            }
        }
    }

    fun steerTurn(note: String, now: Boolean = true) {
        val state = _state.value
        val active = state.activeTurn ?: return
        val conversation = state.activeConversation ?: return
        val host = state.activeWorkspace ?: return
        val projectId = conversation.projectId ?: return
        val remote = gateway ?: return
        if (note.isBlank()) return
        viewModelScope.launch {
            sendRemoteCommand(remote,
                WorkspaceCommand.SteerTurn(
                    host.id,
                    projectId,
                    UUID.randomUUID().toString(),
                    conversation.id,
                    active.requestId,
                    note,
                    now,
                ),
            ).onFailure { notify(it.message ?: "The steering note was not delivered.") }
        }
    }

    /** Sends the active thread's draft as a live steering note while preserving the stop control. */
    fun submitSteer() {
        val state = _state.value
        val active = state.activeTurn ?: return
        val conversation = state.activeConversation ?: return
        val host = state.activeWorkspace ?: return
        val projectId = conversation.projectId ?: return
        val remote = gateway ?: return
        val note = state.draft.text.trim()
        if (note.isEmpty()) return
        viewModelScope.launch {
            sendRemoteCommand(remote,
                WorkspaceCommand.SteerTurn(
                    host.id,
                    projectId,
                    UUID.randomUUID().toString(),
                    conversation.id,
                    active.requestId,
                    note,
                    true,
                ),
            ).onSuccess {
                _state.update { current ->
                    val currentDraft = current.drafts[conversation.threadKey] ?: return@update current
                    if (currentDraft.text.trim() != note) current else current.copy(
                        drafts = current.drafts + (conversation.threadKey to currentDraft.copy(text = "")),
                        notice = "Steering note sent.",
                    )
                }
            }.onFailure { notify(it.message ?: "The steering note was not delivered.") }
        }
    }

    private fun restorePairedHosts() {
        val remote = gateway ?: return
        val store = credentialStore ?: return
        viewModelScope.launch {
            val stored = store.list().getOrElse { error ->
                notify(error.message ?: "Saved remote hosts could not be unlocked.")
                return@launch
            }
            stored.forEach { connection -> restoreHost(remote, connection) }
        }
    }

    private suspend fun restoreHost(remote: RemoteWorkspaceGateway, stored: StoredHostCredential) {
        remote.connect(stored.endpoint, stored.credential).getOrElse { error ->
            val offline = RemoteHost(
                stored.hostId,
                stored.endpoint.name,
                stored.endpoint.baseUrl,
                ConnectionPhase.ERROR,
                error.message ?: "Connection failed.",
            )
            _state.update { it.copy(workspaces = it.workspaces.filterNot { host -> host.id == stored.hostId } + offline) }
            return
        }
        val requestedAt = eventCursors[stored.hostId]
        val snapshot = remote.snapshot(stored.hostId).getOrElse { error ->
            markHostError(stored.hostId, error.message ?: "The host could not be loaded.")
            return
        }
        applySnapshot(
            snapshot,
            makeActive = _state.value.activeWorkspaceId == null,
            requestedAt = requestedAt,
        )
        startEventPolling(stored.hostId)
    }

    private fun applySnapshot(
        snapshot: WorkspaceSnapshot,
        makeActive: Boolean,
        requestedAt: EventCursor?,
    ): Boolean {
        if (!shouldApplyNetworkSnapshot(eventCursors[snapshot.host.id], requestedAt, snapshot.cursor)) return false
        eventCursors[snapshot.host.id] = snapshot.cursor
        _state.update { state ->
            val projectNames = snapshot.projects.associate { it.id to it.name }
            val oldById = state.conversations
                .filter { (it.hostId ?: it.workspaceId) == snapshot.host.id }
                .associateBy { it.id }
            val summaries = snapshot.conversations.map { summary ->
                val old = oldById[summary.id]
                if (old != null && !revisionAtLeast(summary.revision, old.revision)) return@map old
                (old ?: Conversation(
                    id = summary.id,
                    title = summary.title,
                    project = projectNames[summary.projectId] ?: "Project",
                    workspaceId = snapshot.host.id,
                    model = summary.model ?: snapshot.models.firstOrNull()?.key,
                    accessMode = AccessMode.ASK,
                    pinned = summary.pinned,
                    updatedAtMillis = summary.updatedAtMillis,
                    messages = emptyList(),
                    hostId = snapshot.host.id,
                    projectId = summary.projectId,
                    revision = summary.revision,
                    archived = summary.archived,
                )).copy(
                    title = summary.title,
                    project = projectNames[summary.projectId] ?: old?.project ?: "Project",
                    pinned = summary.pinned,
                    updatedAtMillis = summary.updatedAtMillis,
                    hostId = snapshot.host.id,
                    projectId = summary.projectId,
                    revision = summary.revision,
                    archived = summary.archived,
                    model = summary.model ?: old?.model ?: snapshot.models.firstOrNull()?.key,
                )
            }.toMutableList()
            snapshot.selectedThread?.conversation?.let { selected ->
                val index = summaries.indexOfFirst { it.id == selected.id }
                if (index < 0) {
                    summaries.add(0, selected)
                } else if (revisionAtLeast(selected.revision, summaries[index].revision)) {
                    summaries[index] = selected
                }
            }
            val activeKey = when {
                makeActive && snapshot.selectedThread != null -> snapshot.selectedThread.conversation.threadKey
                makeActive -> summaries.maxByOrNull { it.updatedAtMillis }?.threadKey
                state.activeConversation?.let { (it.hostId ?: it.workspaceId) == snapshot.host.id } == true ->
                    state.activeConversationKey?.takeIf { key -> summaries.any { it.threadKey == key } }
                else -> state.activeConversationKey
            }
            val activeProject = summaries.firstOrNull { it.threadKey == activeKey }?.projectId
                ?: snapshot.projects.firstOrNull { it.isDefault }?.id
                ?: snapshot.projects.firstOrNull()?.id
            state.copy(
                workspaces = state.workspaces.filterNot { it.id == snapshot.host.id } + snapshot.host,
                projects = state.projects.filterNot { it.hostId == snapshot.host.id } + snapshot.projects,
                models = state.models.filterNot { it.workspaceId == snapshot.host.id } + snapshot.models,
                conversations = summaries + state.conversations.filterNot { (it.hostId ?: it.workspaceId) == snapshot.host.id },
                destination = if (makeActive) AppDestination.CHAT else state.destination,
                modelPickerOpen = if (makeActive) false else state.modelPickerOpen,
                activeWorkspaceId = if (makeActive) snapshot.host.id else state.activeWorkspaceId,
                activeProjectId = if (makeActive) activeProject else state.activeProjectId,
                activeConversationKey = activeKey,
                activeTurns = state.activeTurns.filterKeys { it.hostId != snapshot.host.id } +
                    snapshot.activeTurns.associateBy { ThreadKey(snapshot.host.id, it.threadId) },
            )
        }
        return true
    }

    private fun startEventPolling(hostId: String) {
        val remote = gateway ?: return
        eventJobs.remove(hostId)?.cancel()
        eventJobs[hostId] = viewModelScope.launch {
            var retryDelay = 1_000L
            while (isActive) {
                try {
                    remote.events(hostId, eventCursors[hostId]).collect { frame ->
                        when (frame) {
                            is WorkspaceStreamFrame.Event -> applyEvent(frame.envelope)
                            is WorkspaceStreamFrame.Reset -> refreshHost(hostId).getOrThrow()
                        }
                    }
                    retryDelay = 1_000L
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Throwable) {
                    val retryable = shouldRetryEventPolling(error)
                    markHostError(
                        hostId,
                        error.message ?: if (retryable) {
                            "Connection interrupted; retrying."
                        } else {
                            "This remote session is no longer valid. Pair this device again."
                        },
                    )
                    if (!retryable) break
                    delay(retryDelay)
                    retryDelay = (retryDelay * 2L).coerceAtMost(30_000L)
                    refreshHost(hostId).getOrNull()
                }
            }
        }
    }

    private suspend fun refreshHost(
        hostId: String,
        selectedThreadId: String? = selectedThreadIdForHost(_state.value, hostId),
        makeActive: Boolean = false,
    ): Result<Unit> {
        val remote = gateway ?: return Result.failure(IllegalStateException("Remote transport is unavailable."))
        // Bootstrap summaries are intentionally light. Ask the host to include the open transcript
        // when resynchronizing this host so an epoch reset cannot leave stale messages on screen.
        val requestedAt = eventCursors[hostId]
        return remote.snapshot(hostId, selectedThreadId).map { snapshot ->
            if (!applySnapshot(snapshot, makeActive = makeActive, requestedAt = requestedAt)) return@map Unit
        }
    }

    /**
     * Retry one ambiguous transport/5xx failure with the exact same envelope. Reusing the command
     * ID is what lets the host return its durable receipt when the first 202 response was lost.
     */
    private suspend fun sendRemoteCommand(
        remote: RemoteWorkspaceGateway,
        command: WorkspaceCommand,
    ): Result<CommandReceipt> {
        val first = remote.send(command)
        val failure = first.exceptionOrNull() ?: return first
        if (!shouldRetryRemoteCommand(failure)) return first
        delay(300)
        return remote.send(command)
    }

    private fun applyEvent(envelope: WorkspaceEventEnvelope) {
        val current = eventCursors[envelope.hostId]
        when (classifyCursor(current, envelope.cursor)) {
            CursorDisposition.DUPLICATE -> return
            CursorDisposition.RESYNC -> {
                viewModelScope.launch { refreshHost(envelope.hostId).getOrNull() }
                return
            }
            CursorDisposition.APPLY -> Unit
        }
        eventCursors[envelope.hostId] = envelope.cursor
        if (envelope.event is WorkspaceEvent.CatalogChanged) {
            viewModelScope.launch { refreshHost(envelope.hostId).getOrNull() }
            return
        }
        if (envelope.event is WorkspaceEvent.ThreadChanged && !hasThread(envelope.hostId, envelope.event.summary.id)) {
            viewModelScope.launch { refreshHost(envelope.hostId).getOrNull() }
            return
        }
        _state.update { state -> reduceEvent(state, envelope) }
        if (envelope.event is WorkspaceEvent.CommandFailed) {
            // A 202 receipt only proves durable acceptance. Dispatch failure requires an
            // authoritative refresh because the command may have applied no visible mutation.
            viewModelScope.launch { refreshHost(envelope.hostId).getOrNull() }
        }
    }

    private fun hasThread(hostId: String, threadId: String): Boolean = _state.value.conversations.any {
        it.id == threadId && (it.hostId ?: it.workspaceId) == hostId
    }

    private fun reduceEvent(state: AntimatterUiState, envelope: WorkspaceEventEnvelope): AntimatterUiState {
        val threadId = envelope.threadId
        val threadKey = threadId?.let { ThreadKey(envelope.hostId, it) }
        return when (val event = envelope.event) {
            is WorkspaceEvent.TextDelta -> state.copy(conversations = state.conversations.map { conversation ->
                if (conversation.threadKey != threadKey) conversation
                else conversation.copy(messages = appendText(conversation.messages, event))
            })
            is WorkspaceEvent.Liveness -> if (threadKey == null) state else state.copy(
                activeTurns = state.activeTurns[threadKey]?.takeIf { it.requestId == event.requestId }?.let { turn ->
                    state.activeTurns + (threadKey to turn.copy(waiting = event.waiting))
                } ?: state.activeTurns,
            )
            is WorkspaceEvent.ToolChanged -> updateTool(state, envelope, event.activity)
            is WorkspaceEvent.ApprovalRequested -> updateTool(state, envelope, event.activity)
            is WorkspaceEvent.ApprovalResolved -> updateApproval(
                state,
                envelope,
                event.requestId,
                event.approvalId,
                event.resolution.name,
            )
            is WorkspaceEvent.SteerAcknowledged -> state.copy(notice = "Steering note delivered.")
            is WorkspaceEvent.ContextUpdated -> state
            is WorkspaceEvent.PreviewReady -> updatePreview(state, envelope, event)
            is WorkspaceEvent.ThreadChanged -> {
                val summary = event.summary
                state.copy(conversations = state.conversations.map {
                    if (it.id == summary.id && (it.hostId ?: it.workspaceId) == envelope.hostId) {
                        it.copy(
                            title = summary.title,
                            pinned = summary.pinned,
                            archived = summary.archived,
                            updatedAtMillis = summary.updatedAtMillis,
                            revision = summary.revision,
                            model = summary.model ?: it.model,
                        )
                    } else it
                })
            }
            WorkspaceEvent.ThreadDeleted -> {
                if (threadKey == null) state else {
                    val remaining = state.conversations.filterNot {
                        it.threadKey == threadKey
                    }
                    val replacement = remaining
                        .filter { (it.hostId ?: it.workspaceId) == envelope.hostId }
                        .maxByOrNull { it.updatedAtMillis }
                        ?: remaining.firstOrNull()
                    state.copy(
                        conversations = remaining,
                        activeConversationKey = if (state.activeConversationKey == threadKey) replacement?.threadKey else state.activeConversationKey,
                        activeWorkspaceId = if (state.activeConversationKey == threadKey) {
                            replacement?.hostId ?: replacement?.workspaceId ?: state.activeWorkspaceId
                        } else state.activeWorkspaceId,
                        activeProjectId = if (state.activeConversationKey == threadKey) replacement?.projectId else state.activeProjectId,
                        activeTurns = state.activeTurns - threadKey,
                        drafts = state.drafts - threadKey,
                    )
                }
            }
            is WorkspaceEvent.CatalogChanged -> state
            is WorkspaceEvent.CommandFailed -> state.copy(notice = event.userMessage)
            is WorkspaceEvent.TurnFinished -> if (
                threadKey == null || state.activeTurns[threadKey]?.requestId != event.requestId
            ) state else state.copy(activeTurns = state.activeTurns - threadKey)
            is WorkspaceEvent.TurnFailed -> {
                if (threadKey == null) state.copy(notice = event.userMessage) else state.copy(
                    activeTurns = if (state.activeTurns[threadKey]?.requestId == event.requestId) {
                        state.activeTurns - threadKey
                    } else state.activeTurns,
                    notice = event.userMessage,
                    conversations = state.conversations.map { conversation ->
                        if (conversation.threadKey != threadKey) conversation else conversation.copy(
                            messages = markFailed(conversation.messages, event.responseMessageId, event.userMessage),
                        )
                    },
                )
            }
            is WorkspaceEvent.Unknown -> state
        }
    }

    private fun appendText(messages: List<ChatMessage>, event: WorkspaceEvent.TextDelta): List<ChatMessage> {
        val existing = messages.indexOfFirst { it.id == event.responseMessageId }
        if (existing < 0) return messages + ChatMessage(
            id = event.responseMessageId,
            role = MessageRole.ASSISTANT,
            content = event.content,
            createdAtMillis = System.currentTimeMillis(),
        )
        return messages.mapIndexed { index, message ->
            if (index == existing) message.copy(content = message.content + event.content) else message
        }
    }

    private fun updateTool(
        state: AntimatterUiState,
        envelope: WorkspaceEventEnvelope,
        activity: ToolActivity,
    ): AntimatterUiState {
        val threadId = envelope.threadId ?: return state
        val threadKey = ThreadKey(envelope.hostId, threadId)
        val responseId = state.activeTurns[threadKey]?.takeIf { it.requestId == activity.requestId }?.responseMessageId
        return state.copy(conversations = state.conversations.map { conversation ->
            if (conversation.threadKey != threadKey) return@map conversation
            val messageIndex = conversation.messages.indexOfLast { message ->
                message.id == responseId || message.tools.any { sameActivity(it, activity) }
            }
            if (messageIndex < 0) {
                conversation.copy(messages = conversation.messages + ChatMessage(
                    id = responseId ?: "response-${activity.requestId}",
                    role = MessageRole.ASSISTANT,
                    content = "",
                    createdAtMillis = System.currentTimeMillis(),
                    tools = listOf(activity),
                ))
            } else conversation.copy(messages = conversation.messages.mapIndexed { index, message ->
                if (index != messageIndex) message else message.copy(
                    tools = if (message.tools.any { sameActivity(it, activity) }) {
                        message.tools.map { if (sameActivity(it, activity)) activity else it }
                    } else message.tools + activity,
                )
            })
        })
    }

    private fun sameActivity(left: ToolActivity, right: ToolActivity): Boolean =
        left.activityId?.let { it == right.activityId } ?: (left.callId == right.callId && left.requestId == right.requestId)

    private fun updateApproval(
        state: AntimatterUiState,
        envelope: WorkspaceEventEnvelope,
        requestId: String,
        approvalId: String,
        resolution: String,
    ): AntimatterUiState = state.copy(conversations = state.conversations.map { conversation ->
        val key = envelope.threadId?.let { ThreadKey(envelope.hostId, it) }
        if (conversation.threadKey != key) conversation else conversation.copy(messages = conversation.messages.map { message ->
            message.copy(tools = message.tools.map { activity ->
                if (activity.requestId != requestId || activity.approvalId != approvalId) activity else activity.copy(
                    awaitingApproval = false,
                    status = if (resolution == "APPROVED") ToolStatus.PENDING else ToolStatus.DENIED,
                )
            })
        })
    })

    private fun updatePreview(
        state: AntimatterUiState,
        envelope: WorkspaceEventEnvelope,
        event: WorkspaceEvent.PreviewReady,
    ): AntimatterUiState = state.copy(conversations = state.conversations.map { conversation ->
        val key = envelope.threadId?.let { ThreadKey(envelope.hostId, it) }
        if (conversation.threadKey != key) conversation else conversation.copy(messages = conversation.messages.map { message ->
            if (event.responseMessageId != null && message.id != event.responseMessageId) message else message.copy(
                tools = message.tools.map { tool ->
                    if (event.activityId != null && tool.activityId == event.activityId) tool.copy(preview = event.preview) else tool
                },
            )
        })
    })

    private fun markFailed(messages: List<ChatMessage>, responseId: String?, userMessage: String): List<ChatMessage> {
        val id = responseId ?: return messages
        if (messages.any { it.id == id }) return messages.map {
            if (it.id == id) it.copy(failed = true, content = it.content.ifBlank { userMessage }) else it
        }
        return messages + ChatMessage(id, MessageRole.ASSISTANT, userMessage, System.currentTimeMillis(), failed = true)
    }

    private fun failLocalTurn(threadKey: ThreadKey, active: ActiveTurn, message: String) {
        _state.update { state ->
            if (state.activeTurns[threadKey]?.requestId != active.requestId) state else state.copy(
                activeTurns = state.activeTurns - threadKey,
                notice = message,
                conversations = state.conversations.map { conversation ->
                    if (conversation.threadKey != threadKey) conversation else conversation.copy(
                        messages = markFailed(conversation.messages, active.responseMessageId, message),
                    )
                },
            )
        }
    }

    private fun loadThread(hostId: String, projectId: String?, threadId: String, quiet: Boolean) {
        val remote = gateway ?: return
        viewModelScope.launch {
            if (projectId == null) {
                refreshHost(hostId, threadId).onFailure {
                    if (!quiet) notify(it.message ?: "The conversation could not be loaded.")
                }
                return@launch
            }
            refreshHost(hostId, threadId).onFailure {
                if (!quiet) notify(it.message ?: "The conversation could not be loaded.")
            }
        }
    }

    private fun markHostError(hostId: String, message: String) {
        _state.update { state ->
            state.copy(
                workspaces = state.workspaces.map {
                    if (it.id == hostId) it.copy(phase = ConnectionPhase.ERROR, detail = message) else it
                },
                notice = message,
            )
        }
    }

    class Factory(
        private val gateway: RemoteWorkspaceGateway,
        private val credentialStore: WorkspaceCredentialStore,
        private val deviceName: String,
        private val clientVersion: String,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            require(modelClass.isAssignableFrom(AntimatterViewModel::class.java))
            return AntimatterViewModel(
                gateway = gateway,
                credentialStore = credentialStore,
                deviceName = deviceName,
                clientVersion = clientVersion,
            ) as T
        }
    }

    private companion object {
        fun disconnectedState(): AntimatterUiState {
            val conversation = newConversation(workspaceId = null, model = null)
            return AntimatterUiState(conversations = listOf(conversation), activeConversationKey = conversation.threadKey)
        }
    }
}

internal fun shouldRetryEventPolling(error: Throwable): Boolean =
    (error as? RemoteWorkspaceException)?.retryable != false

internal fun shouldRetryRemoteCommand(error: Throwable): Boolean {
    val remote = error as? RemoteWorkspaceException ?: return false
    return remote.retryable && (
        remote.code == co.antimatter.app.remote.RemoteFailureCode.NETWORK ||
            remote.code == co.antimatter.app.remote.RemoteFailureCode.HOST_UNAVAILABLE ||
            remote.httpStatus?.let { it in 500..599 } == true
        )
}

internal fun selectedThreadIdForHost(state: AntimatterUiState, hostId: String): String? =
    state.activeConversation
        ?.takeIf { (it.hostId ?: it.workspaceId) == hostId }
        ?.id

internal fun revisionAtLeast(incoming: String?, current: String?): Boolean {
    if (current == null) return true
    if (incoming == null) return false
    val incomingNumber = incoming.toLongOrNull()
    val currentNumber = current.toLongOrNull()
    return if (incomingNumber != null && currentNumber != null) incomingNumber >= currentNumber else incoming == current
}

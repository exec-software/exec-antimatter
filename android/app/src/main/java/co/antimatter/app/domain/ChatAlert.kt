package co.antimatter.app.domain

/** Only routing identities cross into Android notifications. Chat and tool contents stay in the app. */
data class ChatAlertKey(
    val thread: ThreadKey,
    val requestId: String,
    val approvalId: String? = null,
)

sealed interface ChatAlert {
    data class Post(val key: ChatAlertKey) : ChatAlert
    data class Clear(val key: ChatAlertKey) : ChatAlert
    data class ClearThread(val thread: ThreadKey) : ChatAlert
    data class ClearHost(val hostId: String) : ChatAlert
    data class ReconcileApprovals(val hostId: String, val active: Set<ChatAlertKey>) : ChatAlert
}

data class ChatAlertCompletion(val key: ChatAlertKey, val sequence: Long)

data class ChatAlertSnapshot(
    val pendingApprovals: Set<ChatAlertKey>,
    val completedReplies: List<ChatAlertCompletion>,
)

/** Tracks confirmed live approvals and avoids reposting replies consumed by the conversation UI. */
internal class ChatAlertPolicy(private val notify: (ChatAlert) -> Unit) {
    private val approvalsByHost = mutableMapOf<String, Set<ChatAlertKey>>()
    private val postedApprovals = mutableSetOf<ChatAlertKey>()
    private val seenReplies = linkedSetOf<ChatAlertKey>()
    private var visibleThread: ThreadKey? = null

    fun showThread(thread: ThreadKey?) {
        if (visibleThread == thread) return
        visibleThread = thread
        if (thread != null) {
            postedApprovals.removeAll { it.thread == thread }
            notify(ChatAlert.ClearThread(thread))
        }
        postPending()
    }

    fun reconcileApprovals(hostId: String, confirmed: Set<ChatAlertKey>) {
        val previous = approvalsByHost.put(hostId, confirmed)
        if (previous != confirmed) {
            postedApprovals.removeAll { it.thread.hostId == hostId && it !in confirmed }
            notify(ChatAlert.ReconcileApprovals(hostId, confirmed))
        }
        postPending()
    }

    fun refreshPending() {
        postedApprovals.clear()
        postPending()
    }

    fun hasPendingApproval(thread: ThreadKey, requestId: String): Boolean =
        approvalsByHost[thread.hostId].orEmpty().any { it.thread == thread && it.requestId == requestId }

    private fun postPending() {
        for (confirmed in approvalsByHost.values) {
            for (key in confirmed) {
                if (key.thread != visibleThread && postedApprovals.add(key)) notify(ChatAlert.Post(key))
            }
        }
    }

    fun clearApproval(key: ChatAlertKey) {
        val hostId = key.thread.hostId ?: return
        approvalsByHost[hostId]?.let { approvalsByHost[hostId] = it - key }
        postedApprovals.remove(key)
        notify(ChatAlert.Clear(key))
    }

    fun completeTurn(thread: ThreadKey, requestId: String, completed: Boolean) {
        val awaiting = approvalsByHost[thread.hostId].orEmpty().filter {
            it.thread == thread && it.requestId == requestId
        }
        awaiting.forEach(::clearApproval)
        val key = ChatAlertKey(thread, requestId)
        if (!completed || !seenReplies.add(key)) return
        if (seenReplies.size > 512) seenReplies.remove(seenReplies.first())
        if (visibleThread != thread) notify(ChatAlert.Post(key))
    }

    fun removeThread(thread: ThreadKey) {
        val hostId = thread.hostId ?: return
        approvalsByHost[hostId]?.let { confirmed -> approvalsByHost[hostId] = confirmed.filterNot { it.thread == thread }.toSet() }
        postedApprovals.removeAll { it.thread == thread }
        notify(ChatAlert.ClearThread(thread))
    }

    fun removeHost(hostId: String) {
        approvalsByHost.remove(hostId)
        postedApprovals.removeAll { it.thread.hostId == hostId }
        seenReplies.removeAll { it.thread.hostId == hostId }
        notify(ChatAlert.ClearHost(hostId))
    }
}

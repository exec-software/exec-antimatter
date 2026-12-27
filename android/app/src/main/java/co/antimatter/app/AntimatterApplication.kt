package co.antimatter.app

import android.app.Application
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewModelScope
import co.antimatter.app.data.KeystoreDraftStore
import co.antimatter.app.domain.ThreadKey
import co.antimatter.app.notifications.ChatNotificationPreferences
import co.antimatter.app.notifications.ChatNotificationSink
import co.antimatter.app.remote.HttpsRemoteWorkspaceGateway
import co.antimatter.app.remote.KeystoreCredentialStore
import co.antimatter.app.ui.AntimatterViewModel
import kotlinx.coroutines.launch

/** The activity and an opt-in monitor lease the same paired connections and chat state. */
class AntimatterApplication : Application() {
    internal val notificationPreferences by lazy { ChatNotificationPreferences(this) }
    private var currentSession: ChatApplicationSession? = null
    private var leases = 0

    internal fun acquireChatSession(): ChatSessionLease {
        val session = currentSession ?: ChatApplicationSession(this).also { currentSession = it }
        leases++
        return ChatSessionLease(session) {
            if (--leases == 0) {
                session.viewModelStore.clear()
                currentSession = null
            }
        }
    }
}

internal class ChatApplicationSession(application: AntimatterApplication) : ViewModelStoreOwner {
    override val viewModelStore = ViewModelStore()
    private val credentials = KeystoreCredentialStore(application)
    val viewModel = ViewModelProvider(this, AntimatterViewModel.Factory(
        gateway = HttpsRemoteWorkspaceGateway(credentials),
        credentialStore = credentials,
        deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
        clientVersion = BuildConfig.VERSION_NAME,
        draftStore = KeystoreDraftStore(application),
    ))[AntimatterViewModel::class.java]
    private val preferences = application.notificationPreferences
    val alerts = ChatNotificationSink(application, preferences)

    init {
        viewModel.viewModelScope.launch {
            viewModel.chatAlerts.collect { alerts.apply(it) }
        }
        viewModel.viewModelScope.launch {
            var approvalsPreviouslyEnabled = false
            preferences.state.collect { settings ->
                alerts.removeDisabled(settings)
                if (settings.approvalsEnabled && !approvalsPreviouslyEnabled) {
                    viewModel.refreshChatAlerts()
                }
                approvalsPreviouslyEnabled = settings.approvalsEnabled
            }
        }
    }
}

internal class ChatSessionLease(
    val session: ChatApplicationSession,
    private val release: () -> Unit,
) : AutoCloseable {
    private var closed = false

    override fun close() {
        if (closed) return
        closed = true
        release()
    }
}

internal class ChatActivitySession(val lease: ChatSessionLease) : ViewModel(lease) {
    var pendingAlert: ThreadKey? = null
}

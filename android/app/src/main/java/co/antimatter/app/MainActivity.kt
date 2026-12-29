package co.antimatter.app

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import co.antimatter.app.notifications.ChatMonitorService
import co.antimatter.app.notifications.hasChatAlertHost
import co.antimatter.app.ui.AntimatterApp
import co.antimatter.app.ui.theme.AntimatterTheme
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val app get() = application as AntimatterApplication
    private val retainedChat by lazy {
        ViewModelProvider(this, viewModelFactory { initializer { ChatActivitySession(app.acquireChatSession()) } })[
            ChatActivitySession::class.java
        ]
    }
    private val session get() = retainedChat.lease.session
    private val antimatterViewModel get() = session.viewModel

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The app uses a dark surface even when the device theme is light.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        takeNotificationTap(intent)
        watchMonitoringWhileVisible()
        setContent {
            AntimatterTheme {
                AntimatterApp(antimatterViewModel)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        antimatterViewModel.resumeConnections()
        openPendingAlert()
    }

    override fun onResume() {
        super.onResume()
        // A returning Activity can receive its notification intent between onStart and onResume.
        // Let that intent consume its route before foreground visibility clears the tray alert.
        antimatterViewModel.setChatAlertForeground(true)
    }

    override fun onStop() {
        antimatterViewModel.setChatAlertForeground(false)
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeNotificationTap(intent)
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) openPendingAlert()
    }

    private fun takeNotificationTap(intent: Intent) {
        val thread = session.alerts.consume(intent) ?: return
        retainedChat.pendingAlert = thread
    }

    private fun openPendingAlert() {
        val thread = retainedChat.pendingAlert ?: return
        retainedChat.pendingAlert = null
        antimatterViewModel.openAlertConversation(thread)
    }

    private fun watchMonitoringWhileVisible() {
        val preferences = app.notificationPreferences
        val monitor = ChatMonitorService.intent(this)
        lifecycleScope.launch {
            // Android restricts starting a foreground service to user-visible entry points.
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                combine(
                    preferences.state,
                    antimatterViewModel.state.map { it.hasChatAlertHost() }.distinctUntilChanged(),
                ) { settings, hasHost -> settings.anyEnabled && hasHost && preferences.notificationsAllowed() }
                    .distinctUntilChanged()
                    .collect { monitorEnabled ->
                        if (!monitorEnabled) {
                            stopService(monitor)
                            return@collect
                        }
                        try {
                            startForegroundService(monitor)
                        } catch (_: IllegalStateException) {
                            antimatterViewModel.notify(getString(R.string.chat_alert_monitor_unavailable))
                        } catch (_: SecurityException) {
                            antimatterViewModel.notify(getString(R.string.chat_alert_monitor_unavailable))
                        }
                    }
            }
        }
    }
}

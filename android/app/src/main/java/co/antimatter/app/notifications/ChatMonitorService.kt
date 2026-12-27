package co.antimatter.app.notifications

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import co.antimatter.app.AntimatterApplication
import co.antimatter.app.ChatSessionLease
import co.antimatter.app.MainActivity
import co.antimatter.app.R
import co.antimatter.app.domain.AntimatterUiState
import co.antimatter.app.domain.WorkspaceCapability
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/** Keeps the paired conversation connection available after the user backgrounds the app. */
class ChatMonitorService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var lease: ChatSessionLease? = null
    private var watcher: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as AntimatterApplication
        val preferences = app.notificationPreferences
        if (intent?.action == STOP_MONITORING) {
            preferences.disableAll()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        createChatNotificationChannels(this)
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
        } else 0
        ServiceCompat.startForeground(this, MONITOR_NOTIFICATION_ID, monitoringNotification(), type)
        if (watcher == null) {
            val session = app.acquireChatSession().also { lease = it }.session
            watcher = scope.launch {
                combine(
                    preferences.state,
                    session.viewModel.state.map { it.hasChatAlertHost() }.distinctUntilChanged(),
                ) { settings, hasHost -> settings.anyEnabled && hasHost && preferences.notificationsAllowed() }
                    .distinctUntilChanged()
                    .collect { if (!it) stopSelf() }
            }
        }
        lease?.session?.viewModel?.refreshChatAlerts()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        stopForeground(STOP_FOREGROUND_REMOVE)
        lease?.close()
        super.onDestroy()
    }

    private fun monitoringNotification(): Notification {
        val activity = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val showApp = PendingIntent.getActivity(this, 0, activity, PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 0, Intent(this, ChatMonitorService::class.java).setAction(STOP_MONITORING),
            PendingIntent.FLAG_IMMUTABLE)
        val builder = Notification.Builder(this, CHAT_MONITOR_CHANNEL)
            .setSmallIcon(R.drawable.ic_chat_notification)
            .setContentTitle(getString(R.string.chat_alert_monitor_title))
            .setContentText(getString(R.string.chat_alert_monitor_text))
            .setContentIntent(showApp)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setOngoing(true)
            .setShowWhen(false)
            .addAction(Notification.Action.Builder(
                Icon.createWithResource(this, R.drawable.ic_chat_notification),
                getString(R.string.chat_alert_monitor_stop),
                stop,
            ).build())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder.build()
    }

    internal companion object {
        private const val STOP_MONITORING = "co.antimatter.app.action.STOP_CHAT_MONITOR"
        private const val MONITOR_NOTIFICATION_ID = 402

        fun intent(context: Context): Intent = Intent(context, ChatMonitorService::class.java)
    }
}

internal fun AntimatterUiState.hasChatAlertHost(): Boolean =
    workspaces.any { !it.isPreview && !it.requiresPairing && WorkspaceCapability.CHAT in it.capabilities }

package co.antimatter.app.notifications

import android.Manifest
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class ChatNotificationSettings(
    val approvalsEnabled: Boolean = false,
    val completionsEnabled: Boolean = false,
) {
    internal val anyEnabled: Boolean get() = approvalsEnabled || completionsEnabled
}

class ChatNotificationPreferences(context: Context) {
    private val app = context.applicationContext
    private val values = app.getSharedPreferences("antimatter_chat_notifications", Context.MODE_PRIVATE)
    private val settings = processSettings ?: MutableStateFlow(
        ChatNotificationSettings(
            approvalsEnabled = values.getBoolean(APPROVALS, false),
            completionsEnabled = values.getBoolean(COMPLETIONS, false),
        ),
    ).also { processSettings = it }

    val state: StateFlow<ChatNotificationSettings> = settings.asStateFlow()

    fun setApprovalsEnabled(enabled: Boolean) {
        update(settings.value.copy(approvalsEnabled = enabled))
    }

    fun setCompletionsEnabled(enabled: Boolean) {
        update(settings.value.copy(completionsEnabled = enabled))
    }

    internal fun disableAll() {
        update(ChatNotificationSettings())
    }

    fun notificationsAllowed(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return false
        return app.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() == true
    }

    fun openSystemSettings() {
        createChatNotificationChannels(app)
        try {
            app.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            app.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", app.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    private fun update(next: ChatNotificationSettings) {
        if (next == settings.value) return
        values.edit()
            .putBoolean(APPROVALS, next.approvalsEnabled)
            .putBoolean(COMPLETIONS, next.completionsEnabled)
            .apply()
        settings.value = next
    }

    private companion object {
        const val APPROVALS = "approvals"
        const val COMPLETIONS = "completions"
        var processSettings: MutableStateFlow<ChatNotificationSettings>? = null
    }
}

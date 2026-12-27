package co.antimatter.app.notifications

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import co.antimatter.app.MainActivity
import co.antimatter.app.R
import co.antimatter.app.domain.ChatAlert
import co.antimatter.app.domain.ChatAlertKey
import co.antimatter.app.domain.ThreadKey
import org.json.JSONObject
import java.util.UUID

internal const val CHAT_MONITOR_CHANNEL = "chat_monitor"
private const val APPROVAL_CHANNEL = "chat_approvals"
private const val COMPLETION_CHANNEL = "chat_completions"

internal fun createChatNotificationChannels(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    manager.createNotificationChannels(listOf(
        NotificationChannel(APPROVAL_CHANNEL, context.getString(R.string.chat_alert_approval_channel), NotificationManager.IMPORTANCE_HIGH),
        NotificationChannel(COMPLETION_CHANNEL, context.getString(R.string.chat_alert_completion_channel), NotificationManager.IMPORTANCE_DEFAULT),
        NotificationChannel(CHAT_MONITOR_CHANNEL, context.getString(R.string.chat_alert_monitor_channel), NotificationManager.IMPORTANCE_LOW),
    ))
}

/** The activity consumes an opaque, single-use local token instead of trusting intent extras. */
internal class ChatNotificationSink(
    private val context: Context,
    private val preferences: ChatNotificationPreferences,
) {
    private val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
    private val routes = context.getSharedPreferences("antimatter_chat_notification_routes", Context.MODE_PRIVATE)

    fun apply(alert: ChatAlert) {
        when (alert) {
            is ChatAlert.Post -> post(alert.key)
            is ChatAlert.Clear -> clear { it == alert.key }
            is ChatAlert.ClearThread -> clear { it.thread == alert.thread }
            is ChatAlert.ClearHost -> clear { it.thread.hostId == alert.hostId }
            is ChatAlert.ReconcileApprovals -> clear {
                it.thread.hostId == alert.hostId && it.approvalId != null && it !in alert.active
            }
        }
    }

    fun removeDisabled(settings: ChatNotificationSettings) = clear {
        if (it.approvalId != null) !settings.approvalsEnabled else !settings.completionsEnabled
    }

    fun consume(intent: Intent): ThreadKey? {
        if (intent.action != OPEN_CHAT || intent.data?.scheme != ROUTE_SCHEME) return null
        val token = intent.data?.schemeSpecificPart?.takeIf(TOKEN_REGEX::matches) ?: return null
        val route = decode(token, routes.getString(token, null)) ?: return null
        remove(listOf(route))
        return route.key.thread.takeIf { System.currentTimeMillis() - route.createdAt < ALERT_LIFETIME_MS }
    }

    @SuppressLint("MissingPermission", "ApplySharedPref")
    private fun post(key: ChatAlertKey) {
        val host = key.thread.hostId ?: return
        val settings = preferences.state.value
        val approval = key.approvalId != null
        if (!(if (approval) settings.approvalsEnabled else settings.completionsEnabled) || !preferences.notificationsAllowed()) return

        createChatNotificationChannels(context)
        val channel = if (approval) APPROVAL_CHANNEL else COMPLETION_CHANNEL
        if (manager.getNotificationChannel(channel)?.importance == NotificationManager.IMPORTANCE_NONE) return
        val now = System.currentTimeMillis()
        val (expired, active) = records().partition { now - it.createdAt >= ALERT_LIFETIME_MS }
        remove(expired)
        if (active.any { it.key == key }) return
        if (active.size >= MAX_ROUTES) remove(active.sortedBy { it.createdAt }.take(active.size - MAX_ROUTES + 1))

        val token = UUID.randomUUID().toString()
        val record = JSONObject()
            .put("host", host)
            .put("thread", key.thread.threadId)
            .put("request", key.requestId)
            .put("approval", key.approvalId)
            .put("created", now)
        // Persist before posting, so a notification still opens the right chat after process death.
        if (!routes.edit().putString(token, record.toString()).commit()) return
        val open = Intent(context, MainActivity::class.java)
            .setAction(OPEN_CHAT)
            .setData(Uri.fromParts(ROUTE_SCHEME, token, null))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT)
        val public = base(channel)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(context.getString(R.string.chat_alert_public_text))
            .build()
        val alert = base(channel)
            .setContentTitle(context.getString(if (approval) R.string.chat_alert_approval_title else R.string.chat_alert_completion_title))
            .setContentText(context.getString(R.string.chat_alert_open_text))
            .setCategory(if (approval) Notification.CATEGORY_REMINDER else Notification.CATEGORY_STATUS)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setContentIntent(tap)
            .setTimeoutAfter(ALERT_LIFETIME_MS)
            .setAutoCancel(true)
            .build()
        try {
            manager.notify(token, ALERT_ID, alert)
        } catch (_: SecurityException) {
            // The permission can be revoked between the check and the post.
            remove(listOf(Route(token, key, now)))
        }
    }

    private fun base(channel: String) = Notification.Builder(context, channel)
        .setSmallIcon(R.drawable.ic_chat_notification)

    private fun clear(predicate: (ChatAlertKey) -> Boolean) = remove(records().filter { predicate(it.key) })

    private fun records(): List<Route> = routes.all.mapNotNull { (token, entry) ->
        decode(token, entry as? String)
    }

    private fun decode(token: String, entry: String?): Route? {
        if (entry == null) return null
        return runCatching {
            val record = JSONObject(entry)
            val thread = ThreadKey(record.getString("host"), record.getString("thread"))
            val key = ChatAlertKey(thread, record.getString("request"), record.optString("approval").ifEmpty { null })
            Route(token, key, record.getLong("created"))
        }.getOrNull()
    }

    @SuppressLint("ApplySharedPref")
    private fun remove(records: List<Route>) {
        if (records.isEmpty()) return
        val edit = routes.edit()
        for (route in records) {
            edit.remove(route.token)
            manager.cancel(route.token, ALERT_ID)
        }
        edit.commit()
    }

    private data class Route(val token: String, val key: ChatAlertKey, val createdAt: Long)

    private companion object {
        const val OPEN_CHAT = "co.antimatter.app.action.OPEN_CHAT_ALERT"
        const val ROUTE_SCHEME = "antimatter-notification"
        const val ALERT_ID = 1
        const val ALERT_LIFETIME_MS = 7L * 24L * 60L * 60L * 1000L
        const val MAX_ROUTES = 64
        val TOKEN_REGEX = Regex("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
    }
}

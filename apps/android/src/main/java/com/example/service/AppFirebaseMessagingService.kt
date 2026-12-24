package com.example.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.example.MainActivity
import com.example.R
import com.example.enginehost.DeviceIdentity
import com.example.enginehost.WorkspacePermissionStore
import com.example.enginehost.WorkspaceProvisioner
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import engine.push.AppRegistrationManager
import engine.push.PushAlert
import engine.push.PushInbox
import kotlinx.coroutines.runBlocking

/**
 * The silent wake-up receiver.
 *
 * The gateway sends a data-only `{action: "SYNC_PENDING"}` poke when an alert arrives for an
 * install that was offline; the alert itself is buffered server-side and drained here. Nothing
 * in this class posts a notification the workspace did not ask for: every alert is checked
 * against its workspace's Background Alerts switch first, because a mute that only silences the
 * in-app tray would still light up the status bar.
 */
class AppFirebaseMessagingService : FirebaseMessagingService() {

    // FirebaseMessaging's token callbacks are deprecated in this SDK and have no replacement.
    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val manager = AppRegistrationManager(applicationContext)
        manager.storeToken(token)
        runBlocking {
            runCatching { manager.registerInstall(token = token, force = true) }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val action = message.data["action"] ?: message.data["type"] ?: return
        if (!action.equals("SYNC_PENDING", ignoreCase = true) &&
            !action.equals("SYNC_REQUEST", ignoreCase = true) &&
            !action.equals("wakeup_poke", ignoreCase = true)
        ) {
            return
        }
        // FCM hands this callback a background thread with a generous budget, and the drain has
        // to finish before the process can be reclaimed.
        runBlocking { drainAndDeliver(applicationContext) }
    }

    companion object {

        /** Drains the gateway queue and delivers what this install may show. */
        suspend fun drainAndDeliver(context: Context): Int {
            val manager = AppRegistrationManager(context)
            if (DeviceIdentity.appId() == null) return 0
            val alerts = runCatching { manager.drainPending() }.getOrDefault(emptyList())
            if (alerts.isEmpty()) return 0
            val deliverable = alerts.filter { mayShow(context, it) }
            PushInbox.offer(context, deliverable)
            deliverable.forEach { post(context, it) }
            return deliverable.size
        }

        /** A workspace with Background Alerts off never reaches the status bar. */
        private fun mayShow(context: Context, alert: PushAlert): Boolean {
            val spec = WorkspaceProvisioner.defaultWorkspaces
                .firstOrNull { it.workspaceKey.isNotBlank() && it.workspaceKey == alert.workspaceKey }
                ?: return false
            val shipped = spec.defaultTools
            return WorkspacePermissionStore(context).load(spec.tenantId, shipped).backgroundAlertsPush
        }

        fun post(context: Context, alert: PushAlert) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            ensureChannel(manager)
            val spec = WorkspaceProvisioner.defaultWorkspaces
                .firstOrNull { it.workspaceKey.isNotBlank() && it.workspaceKey == alert.workspaceKey }
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                spec?.let { putExtra(EXTRA_TENANT_ID, it.tenantId) }
                alert.route?.let { putExtra(EXTRA_ROUTE, it) }
                alert.section?.let { putExtra(EXTRA_SECTION, it) }
                putExtra(EXTRA_ALERT_ID, alert.id)
            }
            val pending = PendingIntent.getActivity(
                context,
                alert.id.hashCode(),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val notification = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle(alert.title.ifBlank { spec?.displayName ?: "ApexClient" })
                .setContentText(alert.body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pending)
                .build()
            runCatching { manager.notify(alert.id.hashCode(), notification) }
        }

        private fun ensureChannel(manager: NotificationManager) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Workspace alerts", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Alerts from your workspaces"
                    enableVibration(true)
                }
            )
        }

        const val CHANNEL_ID = "apex_workspace_alerts"
        const val EXTRA_TENANT_ID = "tenant_id"
        const val EXTRA_ROUTE = "route"
        const val EXTRA_SECTION = "section"
        const val EXTRA_ALERT_ID = "alert_id"
    }
}

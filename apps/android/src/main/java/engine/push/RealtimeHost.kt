package engine.push

import android.content.Context
import com.example.enginehost.WorkspacePermissionStore
import com.example.enginehost.WorkspaceProvisioner

/**
 * The process-wide owner of [RealtimeEngine].
 *
 * It lives outside the ViewModel because the stream must outlive a rotation and keep delivering
 * while the app is in the background — that is the whole point of a push channel. Alerts land in
 * [PushInbox], which the ViewModel merges into the tray on the next resume.
 */
object RealtimeHost {

    private var engine: RealtimeEngine? = null

    fun install(context: Context) {
        if (engine != null) return
        val appContext = context.applicationContext
        val store = WorkspacePermissionStore(appContext)
        engine = RealtimeEngine(
            appIdProvider = { com.example.enginehost.DeviceIdentity.appId() },
            permissions = { tenantId ->
                val shipped = WorkspaceProvisioner.defaultWorkspaces
                    .firstOrNull { it.tenantId == tenantId }?.defaultTools
                    ?: com.example.enginehost.WorkspaceToolPermissions()
                store.load(tenantId, shipped)
            },
            onAlert = { _, alert -> PushInbox.offer(appContext, listOf(alert)) },
        )
    }

    /** Re-reads the workspace list and the switches; cheap and safe to call on every resume. */
    fun sync() {
        val current = engine ?: return
        current.sync(
            WorkspaceProvisioner.defaultWorkspaces.map { it.tenantId to it.workspaceKey }
        )
    }

    fun stop() {
        engine?.stop()
    }

    /** Channels currently subscribed, for diagnostics. */
    fun activeChannels(): Set<String> = engine?.activeChannels.orEmpty()
}

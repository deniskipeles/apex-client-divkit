package com.example.enginehost

import android.content.Context
import android.content.SharedPreferences

/**
 * Persists each workspace's `Background Alerts & Push` switch.
 *
 * Background callers (the FCM service, the realtime engine) need to read it without a ViewModel,
 * and they must be able to read it before any workspace database opens — hence SharedPreferences.
 * A workspace with no saved row falls back to the bundle's own flag: `load` cannot tell
 * "never saved" from "saved off" otherwise, and those mean different things.
 */
class WorkspacePermissionStore(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun load(tenantId: String, fallback: WorkspaceToolPermissions): WorkspaceToolPermissions {
        val key = keyFor(tenantId)
        if (!prefs.getBoolean("${key}_saved", false)) return fallback
        return WorkspaceToolPermissions(
            backgroundAlertsPush = prefs.getBoolean("${key}_push", fallback.backgroundAlertsPush),
        )
    }

    fun save(tenantId: String, permissions: WorkspaceToolPermissions) {
        val key = keyFor(tenantId)
        prefs.edit()
            .putBoolean("${key}_saved", true)
            .putBoolean("${key}_push", permissions.backgroundAlertsPush)
            .apply()
    }

    /** Every workspace that has a saved row, so startup can hydrate before the UI asks. */
    fun savedWorkspaceIds(): Set<String> = prefs.all.keys
        .filter { it.startsWith(PREFIX) && it.endsWith("_saved") && prefs.getBoolean(it, false) }
        .map { it.removePrefix(PREFIX).removeSuffix("_saved") }
        .toSet()

    fun forget(tenantId: String) {
        val prefix = keyFor(tenantId) + "_"
        val editor = prefs.edit()
        prefs.all.keys.filter { it.startsWith(prefix) }.forEach(editor::remove)
        editor.apply()
    }

    private fun keyFor(tenantId: String) = "$PREFIX$tenantId"

    private companion object {
        const val PREFS_NAME = "apex_workspace_tool_permissions"
        const val PREFIX = "ws_"
    }
}

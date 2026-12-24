package com.example.enginehost

import android.content.Context
import android.content.SharedPreferences

/**
 * Persists each workspace's Workspace Settings switches.
 *
 * The switches were held in `SduiEngineUiState` only, so every restart reset them to the bundle's
 * defaults and a workspace with Beeper switched off beeped again after a cold launch. Background
 * callers (the FCM service, the realtime engine) also need to read them without a ViewModel, and
 * they must be readable before any workspace database opens — hence SharedPreferences.
 *
 * A workspace with no saved row falls back to the spec's own defaults: `load` cannot tell
 * "everything off" from "never saved" otherwise, and those mean different things.
 */
class WorkspacePermissionStore(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun load(tenantId: String, fallback: WorkspaceToolPermissions): WorkspaceToolPermissions {
        val key = keyFor(tenantId)
        if (!prefs.getBoolean("${key}_saved", false)) return fallback
        return WorkspaceToolPermissions(
            hapticVibration = prefs.getBoolean("${key}_haptics", fallback.hapticVibration),
            hardwareBeeperAudio = prefs.getBoolean("${key}_beeper", fallback.hardwareBeeperAudio),
            cameraBarcodeScanner = prefs.getBoolean("${key}_scanner", fallback.cameraBarcodeScanner),
            supervisorBiometricAuth = prefs.getBoolean("${key}_biometrics", fallback.supervisorBiometricAuth),
            clipboardAccess = prefs.getBoolean("${key}_clipboard", fallback.clipboardAccess),
            backgroundAlertsPush = prefs.getBoolean("${key}_push", fallback.backgroundAlertsPush),
            offlinePageCaching = prefs.getBoolean("${key}_offline_cache", fallback.offlinePageCaching),
            realtimeEngineWsSse = prefs.getBoolean("${key}_realtime_ws", fallback.realtimeEngineWsSse),
        )
    }

    fun save(tenantId: String, permissions: WorkspaceToolPermissions) {
        val key = keyFor(tenantId)
        prefs.edit()
            .putBoolean("${key}_saved", true)
            .putBoolean("${key}_haptics", permissions.hapticVibration)
            .putBoolean("${key}_beeper", permissions.hardwareBeeperAudio)
            .putBoolean("${key}_scanner", permissions.cameraBarcodeScanner)
            .putBoolean("${key}_biometrics", permissions.supervisorBiometricAuth)
            .putBoolean("${key}_clipboard", permissions.clipboardAccess)
            .putBoolean("${key}_push", permissions.backgroundAlertsPush)
            .putBoolean("${key}_offline_cache", permissions.offlinePageCaching)
            .putBoolean("${key}_realtime_ws", permissions.realtimeEngineWsSse)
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

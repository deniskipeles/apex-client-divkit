package com.example.enginehost

import android.annotation.SuppressLint
import android.content.Context
import android.provider.Settings
import com.example.BuildConfig
import engine.crypto.WorkspaceIdentity

/**
 * The install's identity, derived from the Android id and the build's app key.
 *
 * `APEX_APP_KEY` (`-PapexAppKey=…`) is the only secret here; everything else is an HMAC of it,
 * so nothing has to be stored, synced or migrated. The app key is injected at build time, which
 * is why a workspace key minted on one workstation resolves on the handset that installed the
 * same build. A blank key fails closed: [appId] is null and the UI says so instead of showing an
 * identifier every install would share.
 */
object DeviceIdentity {

    @Volatile
    private var installedDeviceId: String = ""

    /** The build's app key, or "" when the build did not inject one. */
    val appKey: String get() = BuildConfig.APP_KEY.trim()

    val isConfigured: Boolean get() = appKey.isNotEmpty()

    val deviceId: String get() = installedDeviceId

    /** Reads the platform id once and returns what the settings sheet shows for the app id. */
    @SuppressLint("HardwareIds")
    fun install(context: Context): String {
        if (installedDeviceId.isBlank()) {
            installedDeviceId = runCatching {
                Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID).orEmpty()
            }.getOrDefault("")
        }
        return appIdLabel()
    }

    fun appId(): String? = WorkspaceIdentity.appId(deviceId, appKey)

    fun clientId(workspaceUid: String): String? =
        appId()?.let { WorkspaceIdentity.clientId(it, workspaceUid) }

    fun workspaceKey(workspaceUid: String): String? =
        WorkspaceIdentity.workspaceKey(workspaceUid, appKey)

    /** What the settings sheet shows for the app id when the build has no key. */
    fun appIdLabel(): String = appId() ?: "unavailable (APEX_APP_KEY not set)"
}

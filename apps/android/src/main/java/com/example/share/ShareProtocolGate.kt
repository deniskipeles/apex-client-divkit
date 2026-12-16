package com.example.share

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.wifi.WifiManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat

/** The one-tap fix a failing readiness check offers. */
enum class ShareFix {
    /** Request the runtime permissions for the current API level. */
    PERMISSIONS,

    /** Open the Wi-Fi panel / settings. */
    WIFI,

    /** Open location-source settings (required below API 33 for hotspot discovery). */
    LOCATION
}

data class ShareRequirement(
    val id: String,
    val label: String,
    val satisfied: Boolean,
    val detail: String = "",
    val fix: ShareFix? = null
)

data class ShareGateReport(
    val sdkInt: Int,
    val requirements: List<ShareRequirement>,
    val missingPermissions: List<String>
) {
    val ready: Boolean get() = requirements.all { it.satisfied }

    val blockers: List<ShareRequirement> get() = requirements.filter { !it.satisfied }
}

/**
 * The Xender-style pre-flight gate: permissions and radio state a peer transfer needs.
 *
 * The evaluation is pure so it is unit-testable; [inspect] only reads the platform. Nothing is
 * requested from here — the sheet renders each failing [ShareRequirement] with a one-tap fix.
 * Peer sharing is Wi-Fi-only; Bluetooth is deliberately absent even though the terminal keeps
 * those manifest permissions for thermal printing.
 */
object ShareProtocolGate {

    fun requiredPermissions(sdkInt: Int = Build.VERSION.SDK_INT): List<String> =
        if (sdkInt >= 33) {
            listOf(Manifest.permission.NEARBY_WIFI_DEVICES)
        } else {
            listOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }

    fun evaluate(
        sdkInt: Int,
        granted: Set<String>,
        wifiEnabled: Boolean,
        locationEnabled: Boolean
    ): ShareGateReport {
        val required = requiredPermissions(sdkInt)
        val missingPermissions = required.filter { it !in granted }
        val requirements = buildList {
            add(
                ShareRequirement(
                    id = "permissions",
                    label = if (missingPermissions.isEmpty()) {
                        "Nearby permissions granted"
                    } else {
                        "Nearby permissions needed"
                    },
                    satisfied = missingPermissions.isEmpty(),
                    detail = missingPermissions.joinToString(", ") { it.substringAfterLast('.') },
                    fix = if (missingPermissions.isEmpty()) null else ShareFix.PERMISSIONS
                )
            )
            add(
                ShareRequirement(
                    id = "wifi",
                    label = if (wifiEnabled) "Wi-Fi is on" else "Wi-Fi is off",
                    satisfied = wifiEnabled,
                    detail = if (wifiEnabled) "" else "The offline hotspot and shared-LAN discovery both need Wi-Fi",
                    fix = if (wifiEnabled) null else ShareFix.WIFI
                )
            )
            if (sdkInt < 33) {
                add(
                    ShareRequirement(
                        id = "location",
                        label = if (locationEnabled) "Location services on" else "Location services off",
                        satisfied = locationEnabled,
                        detail = if (locationEnabled) {
                            ""
                        } else {
                            "Android requires location for hotspot discovery below API 33"
                        },
                        fix = if (locationEnabled) null else ShareFix.LOCATION
                    )
                )
            }
        }
        return ShareGateReport(sdkInt, requirements, missingPermissions)
    }

    fun inspect(context: Context): ShareGateReport {
        val sdkInt = Build.VERSION.SDK_INT
        val granted = requiredPermissions(sdkInt).filter {
            ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
        }.toSet()
        return evaluate(
            sdkInt = sdkInt,
            granted = granted,
            wifiEnabled = wifiEnabled(context),
            locationEnabled = locationEnabled(context)
        )
    }

    /** Receiving uses the same Wi-Fi-only gate; the camera is requested by the scanner. */
    fun inspectReceive(context: Context): ShareGateReport = inspect(context)

    fun wifiEnabled(context: Context): Boolean =
        (context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager)
            ?.isWifiEnabled == true

    fun locationEnabled(context: Context): Boolean {
        val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            ?: return false
        return runCatching { LocationManagerCompat.isLocationEnabled(manager) }.getOrDefault(false)
    }
}

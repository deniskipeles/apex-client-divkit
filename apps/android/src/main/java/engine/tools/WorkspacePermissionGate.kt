package engine.tools

import com.example.enginehost.WorkspaceToolPermissions

/**
 * Maps any tool id, shorthand alias or versioned capability to the switch in Workspace Settings
 * that governs it.
 *
 * The table mirrors [NativeToolsSuite]'s id normalizer alias for alias, because a gate that
 * answers `null` for an alias is a gate an alias walks around: `tools://tone/play` and
 * `tools://beeper/beep` are the same tool. A `null` answer means the capability has no switch and
 * is always allowed — local compute (`codec`, `crypto`, `files`, `net`, `print`, `screen`,
 * `code-generate`) and the on-device ML tools, which touch no hardware the operator can revoke.
 */
object WorkspacePermissionGate {

    enum class PermissionFlag(val label: String) {
        HAPTICS("Haptic Vibration"),
        BEEPER("Hardware Beeper Audio"),
        SCANNER("Camera Barcode & QR Scanner"),
        BIOMETRICS("Supervisor Biometric Auth"),
        CLIPBOARD("Clipboard Access"),
        PUSH("Background Alerts & Push"),
        OFFLINE_CACHE("Offline Page Caching"),
        REALTIME("Realtime Engine (WS / SSE)"),
    }

    private val FLAGS: Map<String, PermissionFlag> = buildMap {
        fun gate(flag: PermissionFlag, vararg ids: String) = ids.forEach { put(it, flag) }

        gate(
            PermissionFlag.SCANNER,
            "scan", "scanner", "scan-code", "scan_barcode", "scan-qr", "barcode", "qr", "ocr",
            "read-text", "text-recognition", "vision.scan_code@1", "vision.scan_code",
            // The switch reads "Camera Barcode & QR Scanner"; a capture is the same camera.
            "camera", "photo", "vision.capture_photo@1",
        )
        gate(
            PermissionFlag.HAPTICS,
            "haptics", "device.haptics", "device.haptics@1", "hardware.haptics@1",
            "haptics.perform@1", "vibrate",
        )
        gate(
            PermissionFlag.BEEPER,
            "beeper", "tone", "audio", "device.beeper", "device.beeper@1", "hardware.beeper@1",
        )
        gate(
            PermissionFlag.BIOMETRICS,
            "biometrics", "auth.biometrics", "auth.biometrics@1", "supervisor_auth",
        )
        gate(
            PermissionFlag.CLIPBOARD,
            "clipboard", "device.clipboard", "device.clipboard@1",
        )
        gate(
            PermissionFlag.PUSH,
            "push", "alerts", "network.push", "network.push@1",
        )
        gate(
            PermissionFlag.OFFLINE_CACHE,
            "offline-cache", "offline_cache", "storage.offline_cache", "storage.offline_cache@1",
            "cache",
        )
        gate(
            PermissionFlag.REALTIME,
            "realtime-ws", "realtime_ws", "realtime", "network.realtime", "network.realtime@1",
            "ws", "wss", "sse", "socket",
        )
    }

    /** The flag governing [toolOrCapability], or `null` when it has no switch. */
    fun flagFor(toolOrCapability: String): PermissionFlag? =
        FLAGS[toolOrCapability.trim().lowercase()]

    /** True when the workspace's switches allow [toolOrCapability]. Ungated ids are allowed. */
    fun allows(permissions: WorkspaceToolPermissions, toolOrCapability: String): Boolean =
        when (flagFor(toolOrCapability)) {
            PermissionFlag.HAPTICS -> permissions.hapticVibration
            PermissionFlag.BEEPER -> permissions.hardwareBeeperAudio
            PermissionFlag.SCANNER -> permissions.cameraBarcodeScanner
            PermissionFlag.BIOMETRICS -> permissions.supervisorBiometricAuth
            PermissionFlag.CLIPBOARD -> permissions.clipboardAccess
            PermissionFlag.PUSH -> permissions.backgroundAlertsPush
            PermissionFlag.OFFLINE_CACHE -> permissions.offlinePageCaching
            PermissionFlag.REALTIME -> permissions.realtimeEngineWsSse
            null -> true
        }

    /** Every id in the table, for the coverage test. */
    val gatedIds: Set<String> get() = FLAGS.keys
}

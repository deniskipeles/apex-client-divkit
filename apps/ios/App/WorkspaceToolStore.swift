import Foundation
import Engine

/// Persists the per-workspace tool toggles the Workspace Settings screen edits.
///
/// The launcher applies the stored set to every entry it builds, so a saved choice survives a
/// relaunch and the capability set the router enforces is the one the switches show.
enum WorkspaceToolStore {

    private static let prefix = "apex.workspace.tools."

    /// The eight toggles, in the order the settings screen lists them. Mirrors the Android
    /// `WorkspaceSettingsBottomSheet` rows.
    static let toggles: [(key: String, title: String, detail: String)] = [
        ("hapticVibration", "Haptic vibration", "Vibrate on scans, taps and payment confirmations."),
        ("hardwareBeeperAudio", "Beeper & audio", "Drive the terminal's speaker and beeper."),
        ("cameraBarcodeScanner", "Camera barcode scanner", "Scan items with the rear camera."),
        ("supervisorBiometricAuth", "Supervisor biometrics", "Authorise refunds and voids with Face ID."),
        ("clipboardAccess", "Clipboard", "Read and write the system clipboard."),
        ("backgroundAlertsPush", "Background alerts", "Deliver push and background notifications."),
        ("offlinePageCaching", "Offline page cache", "Keep pages available without a network."),
        ("realtimeEngineWsSse", "Realtime engine", "Open WebSocket and SSE channels.")
    ]

    static func flags(_ permissions: WorkspaceToolPermissions) -> [String: Bool] {
        [
            "hapticVibration": permissions.hapticVibration,
            "hardwareBeeperAudio": permissions.hardwareBeeperAudio,
            "cameraBarcodeScanner": permissions.cameraBarcodeScanner,
            "supervisorBiometricAuth": permissions.supervisorBiometricAuth,
            "clipboardAccess": permissions.clipboardAccess,
            "backgroundAlertsPush": permissions.backgroundAlertsPush,
            "offlinePageCaching": permissions.offlinePageCaching,
            "realtimeEngineWsSse": permissions.realtimeEngineWsSse
        ]
    }

    static func permissions(_ flags: [String: Bool]) -> WorkspaceToolPermissions {
        WorkspaceToolPermissions(
            hapticVibration: flags["hapticVibration"] ?? false,
            hardwareBeeperAudio: flags["hardwareBeeperAudio"] ?? false,
            cameraBarcodeScanner: flags["cameraBarcodeScanner"] ?? false,
            supervisorBiometricAuth: flags["supervisorBiometricAuth"] ?? false,
            clipboardAccess: flags["clipboardAccess"] ?? false,
            backgroundAlertsPush: flags["backgroundAlertsPush"] ?? false,
            offlinePageCaching: flags["offlinePageCaching"] ?? false,
            realtimeEngineWsSse: flags["realtimeEngineWsSse"] ?? false
        )
    }

    /// Nil when the workspace has never been edited, so the bundle's own flags still apply.
    static func load(workspaceId: String) -> WorkspaceToolPermissions? {
        guard let stored = UserDefaults.standard.dictionary(forKey: prefix + workspaceId) else { return nil }
        var flags: [String: Bool] = [:]
        for (key, value) in stored {
            if let flag = value as? Bool { flags[key] = flag }
        }
        return permissions(flags)
    }

    static func save(_ permissions: WorkspaceToolPermissions, workspaceId: String) {
        UserDefaults.standard.set(flags(permissions), forKey: prefix + workspaceId)
    }

    static func clear(workspaceId: String) {
        UserDefaults.standard.removeObject(forKey: prefix + workspaceId)
    }
}

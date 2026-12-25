import Foundation
import Engine

/// Persists the per-workspace tool toggles the Workspace Settings screen edits.
///
/// The launcher applies the stored set to every entry it builds, so a saved choice survives a
/// relaunch and the capability set the router enforces is the one the switches show.
enum WorkspaceToolStore {

    private static let prefix = "apex.workspace.tools."

    /// The one toggle the settings screen lists. Mirrors the Android
    /// `WorkspaceSettingsBottomSheet`: the workspace's tools come from its bundle, and the only
    /// operator choice left is whether its alerts arrive in the background.
    static let toggles: [(key: String, title: String, detail: String)] = [
        ("backgroundAlertsPush", "Background alerts", "Deliver push and background notifications.")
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

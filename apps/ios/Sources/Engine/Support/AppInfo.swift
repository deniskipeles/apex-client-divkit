import Foundation

/// Build identity for the About screen. The host asks this type instead of reading `Bundle`
/// directly, so the mapping stays unit-testable on Linux where the app target does not build.
///
/// iOS has no ABI splits, so the closest analogue of the Android APK architecture is the
/// architecture this binary runs as plus whether it is a simulator build.
public enum AppInfo {

    /// `1.0 (1)`. A blank name still names the build by its number.
    public static func versionLabel(name: String?, build: String?) -> String {
        let trimmedName = (name ?? "").trimmingCharacters(in: .whitespaces)
        let label = trimmedName.isEmpty ? "unknown" : trimmedName
        guard let build, !build.trimmingCharacters(in: .whitespaces).isEmpty else { return label }
        return "\(label) (\(build))"
    }

    public static func architecture(simulator: Bool, arm64: Bool) -> String {
        let arch = arm64 ? "arm64" : "x86_64"
        return simulator ? "\(arch) (simulator)" : "\(arch) (device)"
    }

    public static func currentArchitecture() -> String {
        #if arch(arm64)
        let arm64 = true
        #else
        let arm64 = false
        #endif
        #if targetEnvironment(simulator)
        let simulator = true
        #else
        let simulator = false
        #endif
        return architecture(simulator: simulator, arm64: arm64)
    }

    /// The bundle's own version, or the build's when `Info.plist` carries one.
    public static func currentVersionLabel() -> String {
        versionLabel(
            name: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
            build: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        )
    }
}

import UIKit
import Engine

/// Process-wide wiring: the workspace repository, the per-workspace database manager and the
/// launcher entries. Mirrors `ApexPosApplication` + `WorkspaceProvisioner.defaultWorkspaces` on
/// Android, with the dev channel reading the bundles packaged under `Workspaces/`.
final class AppEnvironment {
    static let shared = AppEnvironment()

    private(set) var repository: WorkspaceRepository?
    private(set) var manager: WorkspaceManager?
    private(set) var entries: [WorkspaceEntry] = []
    private(set) var failures: [WorkspaceRepository.Failure] = []

    /// The dev channel ships plaintext bundles, so a card edit is a resource copy rather than a
    /// rebuild of the terminal engine. `APEX_CHANNEL=prod` switches to the sealed containers.
    /// The Documents container: `databases/`, `workspaces/` (dev imports) and
    /// `workspace_updates/` (applied updates) all live under it.
    private(set) var filesDir: URL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

    private var channel: String {
        (Bundle.main.object(forInfoDictionaryKey: "ApexChannel") as? String) ?? "dev"
    }

    /// The dev channel ships plaintext bundles and is the only channel with a developer surface,
    /// matching `WorkspaceRepository.isDev()` on Android.
    var isDevChannel: Bool { channel == "dev" }

    /// The `APXW` key the prod channel seals a bundle with (`APEX_WORKSPACE_KEY`). This is a
    /// secret: it never leaves the app, and it is not what a QR carries.
    var bundleKey: String {
        (Bundle.main.object(forInfoDictionaryKey: "ApexWorkspaceKey") as? String) ?? ""
    }

    /// The authoring gateway, when the build sets one (`GATEWAY_URL` on Android).
    var gatewayUrl: String? {
        let value = (Bundle.main.object(forInfoDictionaryKey: "ApexGatewayUrl") as? String) ?? ""
        return value.isEmpty ? nil : value
    }

    func bootstrap() {
        guard manager == nil else { return }
        // The platform sinks are process-wide and a tool resolves its own at invoke time, so they
        // have to be installed before the first card renders. Nothing installed them: a generated
        // symbol reported its matrix and no `uri` (the Z-report QR and the code-generator card
        // rendered blank), a haptic and the camera found no host.
        DeviceSinks.install()
        CodeImageHost.install()
        ImagePipelineHost.install()
        CameraHost.install()
        DatePickSheet.install()
        WorkspaceProvisioner.deviceId = UIDevice.current.identifierForVendor?.uuidString ?? ""
        let documents = filesDir
        manager = WorkspaceManager(
            rootDir: documents.appendingPathComponent("databases", isDirectory: true).path
        )
        repository = channel == "prod"
            ? WorkspaceRepository.prod(filesDir: documents, workspaceKey: bundleKey)
            : WorkspaceRepository.dev(filesDir: documents)
        reload()
    }

    func reload() {
        guard let repository else { return }
        let report = repository.loadAll()
        failures = report.failures
        // A saved tool-permission set outranks the bundle's own flags, so Workspace Settings
        // survives a relaunch and the launcher chip counts the enabled tools.
        entries = WorkspaceCatalog.entries(repository: repository).map { entry in
            WorkspaceToolStore.load(workspaceId: entry.id).map { entry.withTools($0) } ?? entry
        }
        // The debug workflow asserts this line: an empty list means the `Workspaces` folder
        // reference did not reach the bundle.
        NSLog("ApexClient launcher: %d workspaces, %d failures", entries.count, failures.count)
    }

    func session(for entry: WorkspaceEntry) -> WorkspaceSession? {
        guard let manager else { return nil }
        return WorkspaceSession(entry: entry, manager: manager, filesDir: filesDir)
    }

    /// Keeps the launcher's copy of a workspace in step after Workspace Settings rebuilds it.
    func replaceEntry(_ entry: WorkspaceEntry) {
        if let index = entries.firstIndex(where: { $0.id == entry.id }) {
            entries[index] = entry
        }
    }
}

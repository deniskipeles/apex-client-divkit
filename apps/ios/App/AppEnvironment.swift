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
    private var channel: String {
        (Bundle.main.object(forInfoDictionaryKey: "ApexChannel") as? String) ?? "dev"
    }

    private var workspaceKey: String {
        (Bundle.main.object(forInfoDictionaryKey: "ApexWorkspaceKey") as? String) ?? ""
    }

    func bootstrap() {
        guard manager == nil else { return }
        WorkspaceProvisioner.deviceId = UIDevice.current.identifierForVendor?.uuidString ?? ""
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        manager = WorkspaceManager(
            rootDir: documents.appendingPathComponent("databases", isDirectory: true).path
        )
        repository = channel == "prod"
            ? WorkspaceRepository.prod(filesDir: documents, workspaceKey: workspaceKey)
            : WorkspaceRepository.dev(filesDir: documents)
        reload()
    }

    func reload() {
        guard let repository else { return }
        let report = repository.loadAll()
        failures = report.failures
        entries = WorkspaceCatalog.entries(repository: repository)
        // The debug workflow asserts this line: an empty list means the `Workspaces` folder
        // reference did not reach the bundle.
        NSLog("ApexClient launcher: %d workspaces, %d failures", entries.count, failures.count)
    }

    func session(for entry: WorkspaceEntry) -> WorkspaceSession? {
        guard let manager else { return nil }
        return WorkspaceSession(entry: entry, manager: manager)
    }
}

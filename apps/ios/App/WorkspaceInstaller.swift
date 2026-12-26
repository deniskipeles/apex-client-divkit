import Foundation
import UIKit
import Engine

/// Installs a workspace bundle the app did not start with: a picked file, or a bundle a QR or a
/// link names.
///
/// The checks are the ones `WorkspaceSharePackager` already applies — a signed `APXW` container is
/// verified (licence, `allowPeerShare`) before anything is written, and a plaintext zip is a dev
/// import that a prod build refuses. This type exists so the launcher's `+`/QR path and the share
/// sheet's receive path run the same code instead of two copies drifting apart.
enum WorkspaceInstaller {
    /// The build's own `APEX_WORKSPACE_KEY`, as bytes. Nil when the build carries none.
    private static var bundleKey: [UInt8]? {
        let text = AppEnvironment.shared.bundleKey
        return text.isEmpty ? nil : try? WorkspaceCipher.key(from: text)
    }

    static func installFile(_ url: URL, filesDir: URL, completion: @escaping (String) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else {
                DispatchQueue.main.async { completion("Cannot read \(url.lastPathComponent)") }
                return
            }
            let message = install(data, name: url.lastPathComponent, filesDir: filesDir)
            DispatchQueue.main.async { completion(message) }
        }
    }

    static func download(_ url: URL, filesDir: URL, completion: @escaping (String) -> Void) {
        URLSession.shared.dataTask(with: url) { data, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard let data, error == nil, (200..<300).contains(status) else {
                let reason = error.map { "\($0.localizedDescription)" } ?? "HTTP \(status)"
                DispatchQueue.main.async { completion("Download failed: \(reason)") }
                return
            }
            let message = install(data, name: url.lastPathComponent, filesDir: filesDir)
            DispatchQueue.main.async { completion(message) }
        }.resume()
    }

    /// The install itself, on the calling queue. Returns the line the sheet or alert shows.
    static func install(_ data: Data, name: String, filesDir: URL) -> String {
        let appId = WorkspaceProvisioner.currentAppId
        if WorkspaceCipher.isEncrypted(data) {
            let verdict = WorkspaceSharePackager.verify(
                bytes: data,
                key: bundleKey,
                appId: appId,
                sourceUrl: "file://\(name)"
            )
            guard case let .accepted(bundle, _, _, _) = verdict else {
                if case let .bounced(reason, _, _) = verdict { return reason }
                return "The package was refused."
            }
            guard let key = bundleKey else {
                return "This build has no workspace key, so it cannot install the package."
            }
            do {
                _ = try WorkspaceSharePackager.install(verdict, key: key, filesDir: filesDir, appId: appId)
                NotificationCenter.default.post(name: .apexWorkspaceRestored, object: bundle.id)
                return "Installed \(bundle.title) \(bundle.versionLabel)"
            } catch {
                return "Install failed: \(error)"
            }
        }

        // A plaintext zip is a dev import, which the prod channel refuses by design.
        let outcome = DevWorkspaceImport.importZip(
            workspaceId: "",
            zip: data,
            filesDir: filesDir,
            devMode: AppEnvironment.shared.isDevChannel
        )
        if outcome.ok, let id = outcome.id {
            NotificationCenter.default.post(name: .apexWorkspaceRestored, object: id)
        }
        return outcome.message
    }
}

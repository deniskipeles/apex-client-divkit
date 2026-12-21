import UIKit
import Engine

/// The in-tenant "Share workspace" and "Receive workspace" sheet.
///
/// Android moves a signed `workspace.bin` handset-to-handset over a local hotspot; this platform
/// has no LAN transport, so the transfer is AirDrop/Files with the same file. The payload and the
/// checks are identical: `WorkspaceSharePackager` reads the signed container, the receiver
/// verifies it (licence, `allowPeerShare`, `APXW`) and only an accepted package is installed.
final class WorkspaceShareViewController: UIViewController {

    private let workspaceId: String
    private let workspaceTitle: String
    private let statusLabel = UILabel()
    private let shareButton = UIButton(type: .system)
    private let receiveButton = UIButton(type: .system)

    init(workspaceId: String, workspaceTitle: String) {
        self.workspaceId = workspaceId
        self.workspaceTitle = workspaceTitle
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Share workspace"
        view.backgroundColor = .systemGroupedBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .close,
            target: self,
            action: #selector(dismissSelf)
        )

        shareButton.setTitle("Send signed workspace.bin", for: .normal)
        shareButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        shareButton.backgroundColor = .secondarySystemBackground
        shareButton.layer.cornerRadius = 12
        shareButton.heightAnchor.constraint(equalToConstant: 48).isActive = true
        shareButton.addTarget(self, action: #selector(shareTapped), for: .touchUpInside)
        shareButton.accessibilityIdentifier = "share_send"

        receiveButton.setTitle("Receive from file…", for: .normal)
        receiveButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        receiveButton.backgroundColor = .secondarySystemBackground
        receiveButton.layer.cornerRadius = 12
        receiveButton.heightAnchor.constraint(equalToConstant: 48).isActive = true
        receiveButton.addTarget(self, action: #selector(receiveTapped), for: .touchUpInside)
        receiveButton.accessibilityIdentifier = "share_receive"

        statusLabel.font = .preferredFont(forTextStyle: .footnote)
        statusLabel.textColor = .secondaryLabel
        statusLabel.numberOfLines = 0
        statusLabel.text = "\(workspaceTitle) · \(workspaceId)"
        statusLabel.accessibilityIdentifier = "share_status"

        let stack = UIStackView(arrangedSubviews: [shareButton, receiveButton, statusLabel])
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
        ])
    }

    @objc private func dismissSelf() { dismiss(animated: true) }

    private var workspaceKey: [UInt8]? {
        let text = AppEnvironment.shared.workspaceKey
        return text.isEmpty ? nil : try? WorkspaceCipher.key(from: text)
    }

    @objc private func shareTapped() {
        do {
            let package = try WorkspaceSharePackager.loadShareableBin(
                id: workspaceId,
                filesDir: AppEnvironment.shared.filesDir,
                key: workspaceKey
            )
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("\(package.id).bin")
            try package.bytes.write(to: url, options: .atomic)
            statusLabel.text = "\(package.title) \(package.versionLabel)\nsha256 \(package.sha256)"
            let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            controller.popoverPresentationController?.sourceView = view
            present(controller, animated: true)
        } catch {
            // A plaintext dev bundle has no signed container, so the reason names that state
            // instead of pretending a share started.
            statusLabel.text = "\(error)"
        }
    }

    @objc private func receiveTapped() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker, animated: true)
    }

    private func install(from url: URL) {
        let filesDir = AppEnvironment.shared.filesDir
        guard let bytes = try? Data(contentsOf: url) else {
            statusLabel.text = "Cannot read \(url.lastPathComponent)"
            return
        }
        if WorkspaceCipher.isEncrypted(bytes) {
            let verdict = WorkspaceSharePackager.verify(
                bytes: bytes,
                key: workspaceKey,
                appId: WorkspaceProvisioner.currentAppId,
                sourceUrl: "file://\(url.lastPathComponent)"
            )
            guard case let .accepted(bundle, _, _, _) = verdict else {
                if case let .bounced(reason, _, _) = verdict { statusLabel.text = reason }
                return
            }
            guard let key = workspaceKey else {
                statusLabel.text = "This build has no workspace key, so it cannot install the package."
                return
            }
            do {
                _ = try WorkspaceSharePackager.install(
                    verdict,
                    key: key,
                    filesDir: filesDir,
                    appId: WorkspaceProvisioner.currentAppId
                )
                statusLabel.text = "Installed \(bundle.title) \(bundle.versionLabel)"
                NotificationCenter.default.post(name: .apexWorkspaceRestored, object: bundle.id)
            } catch {
                statusLabel.text = "Install failed: \(error)"
            }
            return
        }

        // A plaintext zip is a dev import, which is refused outside the dev channel.
        let outcome = DevWorkspaceImport.importZip(
            workspaceId: "",
            zip: bytes,
            filesDir: filesDir,
            devMode: AppEnvironment.shared.isDevChannel
        )
        statusLabel.text = outcome.message
        if outcome.ok, let id = outcome.id {
            NotificationCenter.default.post(name: .apexWorkspaceRestored, object: id)
        }
    }
}

extension WorkspaceShareViewController: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { return }
        install(from: url)
    }
}

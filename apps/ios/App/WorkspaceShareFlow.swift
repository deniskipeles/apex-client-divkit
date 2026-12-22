import CoreImage
import UIKit
import Engine

/// The in-tenant "Share workspace" sheet: a transfer tab and a workspace-key tab.
///
/// Android moves a signed `workspace.bin` handset-to-handset over a local hotspot; this platform
/// has no LAN transport, so the transfer is AirDrop/Files with the same file. The payload and the
/// checks are identical: `WorkspaceSharePackager` reads the signed container, the receiver
/// verifies it (licence, `allowPeerShare`, `APXW`) and only an accepted package is installed.
/// The key tab is the pairing path that needs no transport: the public `wskey_…` as a QR, as
/// copyable text and as a savable image.
final class WorkspaceShareViewController: UIViewController {

    private let workspaceId: String
    private let workspaceTitle: String
    /// The engine-derived public key (`WorkspaceEntry.workspaceKey`), so the QR names the same
    /// workspace the gateway and the desktop see.
    private let publicKey: String
    private let segmented = UISegmentedControl(items: ["Share", "Workspace key"])
    private let shareContainer = UIStackView()
    private let keyContainer = UIStackView()
    private let statusLabel = UILabel()
    private let keyLabel = UILabel()
    private let keyMessageLabel = UILabel()
    private let keyQrView = UIImageView()
    private let shareButton = UIButton(type: .system)
    private let receiveButton = UIButton(type: .system)

    init(workspaceId: String, workspaceTitle: String, workspaceKey: String) {
        self.workspaceId = workspaceId
        self.workspaceTitle = workspaceTitle
        self.publicKey = workspaceKey
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// What a QR or a paste hands over. Empty when the build carries no `ApexAppKey`, which the
    /// tab then explains — the bundle encryption key is a secret and is never rendered here.
    private var keyText: String { publicKey }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Share workspace"
        view.backgroundColor = .systemGroupedBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .close,
            target: self,
            action: #selector(dismissSelf)
        )

        segmented.selectedSegmentIndex = 0
        segmented.addTarget(self, action: #selector(segmentChanged), for: .valueChanged)
        segmented.accessibilityIdentifier = "share_tabs"
        segmented.selectedSegmentTintColor = .systemBackground

        buildShareTab()
        buildKeyTab()

        let content = UIStackView(arrangedSubviews: [segmented, shareContainer, keyContainer])
        content.axis = .vertical
        content.spacing = 16
        content.translatesAutoresizingMaskIntoConstraints = false

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(content)
        view.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 20),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            content.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            content.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            content.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            content.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
        ])

        segmentChanged()
    }

    private func buildShareTab() {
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

        shareContainer.axis = .vertical
        shareContainer.spacing = 16
        shareContainer.addArrangedSubview(shareButton)
        shareContainer.addArrangedSubview(receiveButton)
        shareContainer.addArrangedSubview(statusLabel)
    }

    private func buildKeyTab() {
        keyContainer.axis = .vertical
        keyContainer.spacing = 12

        let heading = UILabel()
        heading.font = .preferredFont(forTextStyle: .subheadline)
        heading.textColor = .secondaryLabel
        heading.numberOfLines = 0
        heading.text = "\(workspaceTitle) · the public key the gateway resolves to this workspace."

        keyQrView.contentMode = .scaleAspectFit
        keyQrView.accessibilityIdentifier = "share_key_qr"
        keyQrView.isAccessibilityElement = true
        keyQrView.accessibilityLabel = "Workspace key QR"
        keyQrView.heightAnchor.constraint(equalToConstant: 220).isActive = true

        keyLabel.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        keyLabel.numberOfLines = 0
        keyLabel.textAlignment = .center
        keyLabel.accessibilityIdentifier = "share_key_text"

        let copyButton = UIButton(type: .system)
        copyButton.setTitle("Copy workspace key", for: .normal)
        copyButton.titleLabel?.font = .preferredFont(forTextStyle: .subheadline)
        copyButton.addTarget(self, action: #selector(copyKeyTapped), for: .touchUpInside)
        copyButton.accessibilityIdentifier = "share_key_copy"

        let downloadButton = UIButton(type: .system)
        downloadButton.setTitle("Save QR image…", for: .normal)
        downloadButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        downloadButton.backgroundColor = .secondarySystemBackground
        downloadButton.layer.cornerRadius = 12
        downloadButton.heightAnchor.constraint(equalToConstant: 48).isActive = true
        downloadButton.addTarget(self, action: #selector(saveKeyImageTapped), for: .touchUpInside)
        downloadButton.accessibilityIdentifier = "share_key_download"

        keyMessageLabel.font = .preferredFont(forTextStyle: .footnote)
        keyMessageLabel.textColor = .secondaryLabel
        keyMessageLabel.numberOfLines = 0
        keyMessageLabel.accessibilityIdentifier = "share_key_message"

        keyContainer.addArrangedSubview(heading)
        keyContainer.addArrangedSubview(keyQrView)
        keyContainer.addArrangedSubview(keyLabel)
        keyContainer.addArrangedSubview(copyButton)
        keyContainer.addArrangedSubview(downloadButton)
        keyContainer.addArrangedSubview(keyMessageLabel)
    }

    @objc private func segmentChanged() {
        let keyTab = segmented.selectedSegmentIndex == 1
        shareContainer.isHidden = keyTab
        keyContainer.isHidden = !keyTab
        if keyTab { refreshKeyTab() }
    }

    private func refreshKeyTab() {
        let key = keyText
        guard !key.isEmpty else {
            keyQrView.image = nil
            keyLabel.text = "—"
            keyMessageLabel.text = "This build has no APP_KEY, so it derives no workspace key. "
                + "Set APEX_APP_KEY when building to pair this install with a gateway."
            return
        }
        keyLabel.text = key
        keyQrView.image = Self.qrImage(from: key)
        keyMessageLabel.text = "Scan this code on the receiving device, or paste the key into dev tools → Share link."
    }

    @objc private func copyKeyTapped() {
        guard !keyText.isEmpty else { return }
        UIPasteboard.general.string = keyText
        keyMessageLabel.text = "Workspace key copied"
    }

    @objc private func saveKeyImageTapped() {
        guard let image = keyQrView.image else {
            keyMessageLabel.text = "No workspace key to render."
            return
        }
        let controller = UIActivityViewController(activityItems: [image], applicationActivities: nil)
        controller.popoverPresentationController?.sourceView = keyQrView
        present(controller, animated: true)
    }

    /// The key as a QR, drawn at 10x and scaled by the image view.
    private static func qrImage(from text: String) -> UIImage? {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)) else {
            return nil
        }
        let context = CIContext()
        guard let cgImage = context.createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cgImage)
    }

    @objc private func dismissSelf() { dismiss(animated: true) }

    /// The `APXW` bundle key as bytes; nil in a build without one.
    private var bundleKey: [UInt8]? {
        let text = AppEnvironment.shared.bundleKey
        return text.isEmpty ? nil : try? WorkspaceCipher.key(from: text)
    }

    @objc private func shareTapped() {
        do {
            let package = try WorkspaceSharePackager.loadShareableBin(
                id: workspaceId,
                filesDir: AppEnvironment.shared.filesDir,
                key: bundleKey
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
                key: bundleKey,
                appId: WorkspaceProvisioner.currentAppId,
                sourceUrl: "file://\(url.lastPathComponent)"
            )
            guard case let .accepted(bundle, _, _, _) = verdict else {
                if case let .bounced(reason, _, _) = verdict { statusLabel.text = reason }
                return
            }
            guard let key = bundleKey else {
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

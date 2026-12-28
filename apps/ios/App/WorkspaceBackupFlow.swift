import UIKit
import Engine

/// Backup and restore for one workspace, from the workspace overflow menu.
///
/// Export writes a `.apxbak` (sealed with the workspace key, or with the passphrase the operator
/// typed) or, on the dev channel, a plain `.zip`; the file then goes to Files/AirDrop through the
/// system share sheet, which is the iOS equivalent of Android's `Downloads/ApexClient/`.
/// Restore reads the picked archive through `WorkspaceBackupManager`, which validates the checks
/// sums, the schema version and the licence before it touches live data.
final class WorkspaceBackupViewController: UIViewController {

    private let workspaceId: String
    private let workspaceTitle: String
    private let passphraseField = UITextField()
    private let plainSwitch = UISwitch()
    private let plainRow = UIStackView()
    private let statusLabel = UILabel()
    private let isDevChannel = AppEnvironment.shared.isDevChannel

    init(workspaceId: String, workspaceTitle: String) {
        self.workspaceId = workspaceId
        self.workspaceTitle = workspaceTitle
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Backup"
        view.backgroundColor = .systemGroupedBackground
        let close = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(dismissSelf))
        close.accessibilityLabel = "Close"
        navigationItem.rightBarButtonItem = close
        buildLayout()
    }

    private func buildLayout() {
        passphraseField.placeholder = "Passphrase (blank uses this device's key)"
        passphraseField.borderStyle = .roundedRect
        passphraseField.isSecureTextEntry = true
        passphraseField.autocapitalizationType = .none
        passphraseField.autocorrectionType = .no
        passphraseField.accessibilityIdentifier = "backup_passphrase"

        plainSwitch.isOn = false
        plainSwitch.accessibilityIdentifier = "backup_plain"
        let plainLabel = UILabel()
        plainLabel.text = "Plain .zip (dev only)"
        plainLabel.font = .preferredFont(forTextStyle: .subheadline)
        plainRow.axis = .horizontal
        plainRow.spacing = 12
        plainRow.alignment = .center
        plainRow.addArrangedSubview(plainLabel)
        plainRow.addArrangedSubview(plainSwitch)
        // The plain archive is an unencrypted copy of the tenant database, so it only exists on
        // the dev channel — the same gate `plain = true` has in the engine.
        plainRow.isHidden = !isDevChannel

        let exportButton = UIButton(type: .system)
        exportButton.setTitle("Export backup", for: .normal)
        exportButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        exportButton.backgroundColor = .secondarySystemBackground
        exportButton.layer.cornerRadius = 12
        exportButton.heightAnchor.constraint(equalToConstant: 48).isActive = true
        exportButton.addTarget(self, action: #selector(exportTapped), for: .touchUpInside)
        exportButton.accessibilityIdentifier = "backup_export"

        let restoreButton = UIButton(type: .system)
        restoreButton.setTitle("Restore from file…", for: .normal)
        restoreButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        restoreButton.backgroundColor = .secondarySystemBackground
        restoreButton.layer.cornerRadius = 12
        restoreButton.heightAnchor.constraint(equalToConstant: 48).isActive = true
        restoreButton.addTarget(self, action: #selector(restoreTapped), for: .touchUpInside)
        restoreButton.accessibilityIdentifier = "backup_restore"

        statusLabel.text = "\(workspaceTitle) · \(workspaceId)"
        statusLabel.font = .preferredFont(forTextStyle: .footnote)
        statusLabel.textColor = .secondaryLabel
        statusLabel.numberOfLines = 0
        statusLabel.accessibilityIdentifier = "backup_status"

        let stack = UIStackView(arrangedSubviews: [passphraseField, plainRow, exportButton, restoreButton, statusLabel])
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

    @objc private func dismissSelf() {
        dismiss(animated: true)
    }

    /// The `APXW` bundle key as bytes; nil in a build without one.
    private var bundleKey: [UInt8]? {
        let text = AppEnvironment.shared.bundleKey
        return text.isEmpty ? nil : try? WorkspaceCipher.key(from: text)
    }

    @objc private func exportTapped() {
        guard let manager = AppEnvironment.shared.manager else { return }
        let filesDir = AppEnvironment.shared.filesDir
        let cacheDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let plain = isDevChannel && plainSwitch.isOn
        let passphrase = passphraseField.text ?? ""
        let name = "\(workspaceId)-\(Int(Date().timeIntervalSince1970)).\(plain ? "zip" : "apxbak")"
        let output = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        setBusy("Exporting…")
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            do {
                let info = try WorkspaceBackupManager.export(
                    workspaceId: self?.workspaceId ?? "",
                    manager: manager,
                    filesDir: filesDir,
                    cacheDir: cacheDir,
                    output: output,
                    passphrase: passphrase.isEmpty ? nil : passphrase,
                    workspaceKey: self?.bundleKey,
                    plain: plain
                )
                DispatchQueue.main.async {
                    self?.setStatus("Exported \(info.fileCount) file(s), \(info.sizeBytes) bytes")
                    self?.share(url: output)
                }
            } catch {
                DispatchQueue.main.async { self?.setStatus("Export failed: \(error)") }
            }
        }
    }

    @objc private func restoreTapped() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker, animated: true)
    }

    private func restore(from url: URL) {
        guard let manager = AppEnvironment.shared.manager else { return }
        let filesDir = AppEnvironment.shared.filesDir
        let cacheDir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let passphrase = passphraseField.text ?? ""
        let overwrite = AppEnvironment.shared.manager?.hasDatabase(workspaceId) ?? false
        setBusy("Restoring…")
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            do {
                let archive = try Data(contentsOf: url)
                let result = try WorkspaceBackupManager.restore(
                    archive: archive,
                    manager: manager,
                    filesDir: filesDir,
                    cacheDir: cacheDir,
                    passphrase: passphrase.isEmpty ? nil : passphrase,
                    workspaceKey: self?.bundleKey,
                    appId: WorkspaceProvisioner.currentAppId,
                    overwrite: overwrite
                )
                DispatchQueue.main.async {
                    self?.setStatus("Restored \(result.recordCount) record(s), \(result.fileCount) file(s)")
                    NotificationCenter.default.post(name: .apexWorkspaceRestored, object: result.workspaceId)
                }
            } catch {
                DispatchQueue.main.async { self?.setStatus("Restore failed: \(error)") }
            }
        }
    }

    private func share(url: URL) {
        let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        controller.popoverPresentationController?.sourceView = view
        present(controller, animated: true)
    }

    private func setBusy(_ text: String) {
        statusLabel.text = text
        view.isUserInteractionEnabled = false
    }

    private func setStatus(_ text: String) {
        view.isUserInteractionEnabled = true
        statusLabel.text = text
    }
}

extension WorkspaceBackupViewController: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { return }
        restore(from: url)
    }
}

extension Notification.Name {
    /// Posted after a restore swapped a workspace's database, so the host can re-provision it.
    static let apexWorkspaceRestored = Notification.Name("apex.workspace.restored")
}

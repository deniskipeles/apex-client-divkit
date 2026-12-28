import UIKit
import Engine

/// The workspace file manager: every sandbox on the device, then a directory browser with a text
/// preview. Mirrors the Android Files tab, including the rule that a binary file is described
/// rather than rendered.
final class FilesViewController: UITableViewController {

    private struct Section {
        let title: String
        let entries: [FsEntry]
    }

    /// Set when this screen is the Hub tab; nil when it browses one directory.
    private let filesDir: URL?
    private let directory: String?
    private let workspaceId: String?
    /// Set when the workspace menu presents this browser: a modal needs a way out, and the
    /// workspace host hides its navigation bar.
    private let showsClose: Bool
    private var sections: [Section] = []

    /// Root: one section per sandbox root, so an imported bundle and an applied update are told
    /// apart instead of merged into one anonymous list.
    init(filesDir: URL) {
        self.filesDir = filesDir
        self.directory = nil
        self.workspaceId = nil
        self.showsClose = false
        super.init(style: .insetGrouped)
    }

    init(directory: String, workspaceId: String? = nil, showsClose: Bool = false) {
        self.filesDir = nil
        self.directory = directory
        self.workspaceId = workspaceId
        self.showsClose = showsClose
        super.init(style: .insetGrouped)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = directory.map { ($0 as NSString).lastPathComponent } ?? "Files"
        tableView.accessibilityIdentifier = "files_table"
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "file")
        if showsClose {
            let close = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(dismissSelf))
            close.accessibilityLabel = "Close"
            navigationItem.rightBarButtonItem = close
        }
        reload()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        reload()
    }

    @objc private func dismissSelf() {
        dismiss(animated: true)
    }

    private func reload() {
        if let directory {
            sections = [Section(title: "", entries: WorkspaceFileSystem.sort(WorkspaceFileSystem.listEntries(directory)))]
        } else if let filesDir {
            let roots = [
                ("Sandboxes", WorkspaceRepository.IMPORT_ROOT),
                ("Applied updates", WorkspaceUpdate.ROOT)
            ]
            sections = roots.map { label, folder in
                let path = filesDir.appendingPathComponent(folder, isDirectory: true).path
                let entries = WorkspaceFileSystem.listEntries(path).filter { $0.isDirectory }
                return Section(title: label, entries: entries)
            }
        }
        tableView.reloadData()
        updateEmptyState()
    }

    /// An empty sandbox still says what lives there and offers the root browser, so the sheet the
    /// workspace menu opens is never a blank page with a title.
    private func updateEmptyState() {
        guard sections.allSatisfy({ $0.entries.isEmpty }) else {
            tableView.backgroundView = nil
            return
        }
        let label = UILabel()
        if let directory {
            let name = workspaceId ?? (directory as NSString).lastPathComponent
            label.text = "\(name) has no files yet.\n"
                + "Media a card saves, previews and backups land here.\n\n"
                + "Sandbox: \(WorkspaceFileSystem.humanSize(WorkspaceFileSystem.directorySize(directory)))"
        } else {
            label.text = "No workspace folders yet.\nOpen a workspace to create one."
        }
        label.textAlignment = .center
        label.numberOfLines = 0
        label.textColor = .secondaryLabel
        label.accessibilityIdentifier = "files_empty"

        let stack = UIStackView(arrangedSubviews: [label])
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center
        if directory != nil {
            let browse = UIButton(type: .system)
            browse.setTitle("Browse all workspaces", for: .normal)
            browse.titleLabel?.font = .preferredFont(forTextStyle: .headline)
            browse.accessibilityIdentifier = "files_browse_all"
            browse.addTarget(self, action: #selector(browseAll), for: .touchUpInside)
            stack.addArrangedSubview(browse)
        }

        let container = UIView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: container.widthAnchor, constant: -48)
        ])
        tableView.backgroundView = container
    }

    /// The root listing every sandbox and applied update — the same list the Hub's Files tab shows.
    @objc private func browseAll() {
        navigationController?.pushViewController(
            FilesViewController(filesDir: AppEnvironment.shared.filesDir),
            animated: true
        )
    }

    private func entry(at indexPath: IndexPath) -> FsEntry? {
        let rows = sections[indexPath.section].entries
        guard indexPath.row < rows.count else { return nil }
        return rows[indexPath.row]
    }

    // MARK: - Table

    override func numberOfSections(in tableView: UITableView) -> Int { sections.count }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        sections[section].entries.count
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        let model = sections[section]
        guard !model.entries.isEmpty else { return nil }
        return directory == nil ? model.title : "\(model.entries.count) items"
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "file", for: indexPath)
        guard let entry = entry(at: indexPath) else { return cell }
        cell.accessibilityIdentifier = "file_cell_\(entry.name)"
        var content = UIListContentConfiguration.subtitleCell()
        content.text = entry.name
        content.secondaryText = entry.isDirectory
            ? "Folder"
            : "\(WorkspaceFileSystem.humanSize(entry.sizeBytes)) · .\(entry.extension)"
        content.image = UIImage(systemName: entry.isDirectory ? "folder" : "doc.text")
        cell.contentConfiguration = content
        cell.accessoryType = entry.isDirectory ? .disclosureIndicator : .none
        cell.selectionStyle = .default
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard let entry = entry(at: indexPath) else { return }

        if entry.isDirectory {
            navigationController?.pushViewController(
                FilesViewController(directory: entry.path, workspaceId: workspaceId),
                animated: true
            )
            return
        }
        if entry.isTextPreviewable {
            navigationController?.pushViewController(FilePreviewViewController(path: entry.path), animated: true)
            return
        }
        let alert = UIAlertController(
            title: entry.name,
            message: "No inline preview for .\(entry.extension) files. Size: \(WorkspaceFileSystem.humanSize(entry.sizeBytes)).",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "OK", style: .cancel))
        present(alert, animated: true)
    }
}

/// Read-only text preview for a sandbox file.
final class FilePreviewViewController: UIViewController {

    private let path: String

    init(path: String) {
        self.path = path
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = (path as NSString).lastPathComponent

        let text = UITextView()
        text.accessibilityIdentifier = "file_preview"
        text.isEditable = false
        text.alwaysBounceVertical = true
        text.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        text.text = WorkspaceFileSystem.readTextPreview(path) ?? "This file could not be read."
        text.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(text)
        NSLayoutConstraint.activate([
            text.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            text.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            text.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            text.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }
}

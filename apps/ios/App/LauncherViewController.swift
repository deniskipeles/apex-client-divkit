import UIKit
import Engine

/// The Hub: the workspace launcher, shaped like Android's `TenantLauncherScreen` + `MainActivity`.
///
/// Android draws its own top bar (logo chip, wordmark, list/QR/dev/gear actions over a hairline),
/// a pill search field, a two-column grid of workspace cards and a floating `+`, with the Hub /
/// Files / Notifications bar underneath. A `UINavigationBar` cannot express that bar, so this
/// screen hides it and builds the chrome itself; a pushed workspace shows the bar again.
final class LauncherViewController: UIViewController {
    private let header = UIView()
    private let headerDivider = UIView()
    private let searchContainer = UIView()
    private let searchField = UITextField()
    private let flow = UICollectionViewFlowLayout()
    private var collection: UICollectionView!
    private let fab = UIButton(type: .custom)
    private let emptyState = UIStackView()
    private let aboutButton = UIControl()
    private let subtitleLabel = UILabel()
    private let gridToggle = UIButton(type: .system)
    private let qrButton = UIButton(type: .system)
    private let devButton = UIButton(type: .system)
    private let settingsButton = UIButton(type: .system)

    private var entries: [WorkspaceEntry] = []
    private var failures: [WorkspaceRepository.Failure] = []
    private var query = ""
    private var isGridView = true
    private var heights: [String: CGFloat] = [:]

    private var visibleEntries: [WorkspaceEntry] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return entries }
        return entries.filter { entry in
            entry.title.lowercased().contains(trimmed)
                || entry.id.lowercased().contains(trimmed)
                || entry.terminal.lowercased().contains(trimmed)
                || entry.subtitle.lowercased().contains(trimmed)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Apex Client"
        view.backgroundColor = Palette.background
        buildHeader()
        buildSearch()
        buildGrid()
        buildFab()
        buildEmptyState()
        reload()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: animated)
        isGridView = (UserDefaults.standard.object(forKey: "launcher_grid_view") as? Bool) ?? true
        reload()
    }

    // MARK: - Chrome

    private func buildHeader() {
        header.translatesAutoresizingMaskIntoConstraints = false
        header.backgroundColor = Palette.surface
        view.addSubview(header)

        let logo = UIView()
        logo.translatesAutoresizingMaskIntoConstraints = false
        logo.backgroundColor = Palette.primary
        logo.layer.cornerRadius = 12
        logo.layer.cornerCurve = .continuous
        let logoIcon = UIImageView(image: UIImage(
            systemName: "rectangle.connected.to.line.below",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold)
        ))
        logoIcon.translatesAutoresizingMaskIntoConstraints = false
        logoIcon.tintColor = Palette.onPrimary
        logoIcon.contentMode = .scaleAspectFit
        logo.addSubview(logoIcon)
        NSLayoutConstraint.activate([
            logo.widthAnchor.constraint(equalToConstant: 38),
            logo.heightAnchor.constraint(equalToConstant: 38),
            logoIcon.centerXAnchor.constraint(equalTo: logo.centerXAnchor),
            logoIcon.centerYAnchor.constraint(equalTo: logo.centerYAnchor),
            logoIcon.widthAnchor.constraint(equalToConstant: 24),
            logoIcon.heightAnchor.constraint(equalToConstant: 24)
        ])

        let wordmark = UILabel()
        wordmark.text = "ApexClient"
        wordmark.font = Palette.font(17, .bold)
        wordmark.textColor = Palette.onSurface

        subtitleLabel.font = Palette.font(11)
        subtitleLabel.textColor = Palette.onSurfaceVariant
        subtitleLabel.numberOfLines = 2

        let copy = UIStackView(arrangedSubviews: [wordmark, subtitleLabel])
        copy.axis = .vertical
        copy.spacing = 0
        copy.alignment = .fill
        copy.isUserInteractionEnabled = false

        aboutButton.translatesAutoresizingMaskIntoConstraints = false
        aboutButton.accessibilityIdentifier = "launcher_about_button"
        aboutButton.accessibilityLabel = "About ApexClient"
        aboutButton.isAccessibilityElement = true
        aboutButton.addTarget(self, action: #selector(showAbout), for: .touchUpInside)
        aboutButton.addSubview(copy)
        copy.pinEdges(to: aboutButton)

        configure(gridToggle, "list.bullet", "Switch to List View", #selector(toggleLayout))
        configure(qrButton, "qrcode.viewfinder", "Scan a workspace code", #selector(scanCode))
        configure(devButton, "wrench.and.screwdriver", "About & support", #selector(showAbout))
        configure(settingsButton, "gearshape", "Engine & App Settings", #selector(showSettings))
        gridToggle.accessibilityIdentifier = "top_bar_toggle_grid_list_button"
        qrButton.accessibilityIdentifier = "top_bar_qr_pair_button"
        devButton.accessibilityIdentifier = "top_bar_dev_tools_button"
        settingsButton.accessibilityIdentifier = "top_bar_app_settings_button"

        let actions = UIStackView(arrangedSubviews: [gridToggle, qrButton, devButton, settingsButton])
        actions.axis = .horizontal
        actions.spacing = 0

        let row = UIStackView(arrangedSubviews: [logo, aboutButton, UIView(), actions])
        row.translatesAutoresizingMaskIntoConstraints = false
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = 10
        header.addSubview(row)
        row.pinEdges(to: header, insets: UIEdgeInsets(top: 8, left: 16, bottom: 8, right: 8))

        headerDivider.translatesAutoresizingMaskIntoConstraints = false
        headerDivider.backgroundColor = Palette.outlineVariant
        view.addSubview(headerDivider)

        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            headerDivider.topAnchor.constraint(equalTo: header.bottomAnchor),
            headerDivider.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            headerDivider.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            headerDivider.heightAnchor.constraint(equalToConstant: 1),
            row.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
    }

    private func configure(_ button: UIButton, _ symbol: String, _ label: String, _ action: Selector) {
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setImage(UIImage(
            systemName: symbol,
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .regular)
        ), for: .normal)
        button.tintColor = Palette.onSurface
        button.accessibilityLabel = label
        button.addTarget(self, action: action, for: .touchUpInside)
        NSLayoutConstraint.activate([
            button.widthAnchor.constraint(equalToConstant: 40),
            button.heightAnchor.constraint(equalToConstant: 40)
        ])
    }

    private func buildSearch() {
        searchContainer.translatesAutoresizingMaskIntoConstraints = false
        searchContainer.backgroundColor = Palette.surface
        searchContainer.applyBorder(Palette.outline, radius: 14)
        view.addSubview(searchContainer)

        let glass = UIImageView(image: UIImage(
            systemName: "magnifyingglass",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .regular)
        ))
        glass.translatesAutoresizingMaskIntoConstraints = false
        glass.tintColor = Palette.onSurfaceVariant
        glass.contentMode = .scaleAspectFit
        searchContainer.addSubview(glass)

        searchField.translatesAutoresizingMaskIntoConstraints = false
        searchField.font = Palette.font(15)
        searchField.textColor = Palette.onSurface
        searchField.tintColor = Palette.primary
        searchField.attributedPlaceholder = NSAttributedString(
            string: "Search workspaces or URLs…",
            attributes: [.foregroundColor: Palette.onSurfaceVariant, .font: Palette.font(15)]
        )
        searchField.accessibilityIdentifier = "launcher_search_input"
        searchField.clearButtonMode = .whileEditing
        searchField.addTarget(self, action: #selector(searchChanged), for: .editingChanged)
        searchContainer.addSubview(searchField)

        NSLayoutConstraint.activate([
            searchContainer.topAnchor.constraint(equalTo: headerDivider.bottomAnchor, constant: 10),
            searchContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            searchContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            searchContainer.heightAnchor.constraint(equalToConstant: 56),
            glass.leadingAnchor.constraint(equalTo: searchContainer.leadingAnchor, constant: 16),
            glass.centerYAnchor.constraint(equalTo: searchContainer.centerYAnchor),
            glass.widthAnchor.constraint(equalToConstant: 20),
            glass.heightAnchor.constraint(equalToConstant: 20),
            searchField.leadingAnchor.constraint(equalTo: glass.trailingAnchor, constant: 12),
            searchField.trailingAnchor.constraint(equalTo: searchContainer.trailingAnchor, constant: -12),
            searchField.centerYAnchor.constraint(equalTo: searchContainer.centerYAnchor)
        ])
    }

    private func buildGrid() {
        flow.minimumInteritemSpacing = 12
        flow.minimumLineSpacing = 12
        flow.sectionInset = UIEdgeInsets(top: 6, left: 16, bottom: 96, right: 16)
        collection = UICollectionView(frame: .zero, collectionViewLayout: flow)
        collection.translatesAutoresizingMaskIntoConstraints = false
        collection.backgroundColor = .clear
        collection.dataSource = self
        collection.delegate = self
        collection.accessibilityIdentifier = "launcher_table"
        collection.register(WorkspaceGridCell.self, forCellWithReuseIdentifier: WorkspaceGridCell.reuseIdentifier)
        view.addSubview(collection)

        NSLayoutConstraint.activate([
            collection.topAnchor.constraint(equalTo: searchContainer.bottomAnchor, constant: 4),
            collection.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collection.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            collection.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    private func buildFab() {
        fab.translatesAutoresizingMaskIntoConstraints = false
        fab.backgroundColor = Palette.primary
        fab.tintColor = Palette.onPrimary
        fab.setImage(UIImage(
            systemName: "plus",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 26, weight: .medium)
        ), for: .normal)
        fab.layer.cornerRadius = 18
        fab.layer.cornerCurve = .continuous
        fab.layer.shadowColor = UIColor.black.cgColor
        fab.layer.shadowOpacity = 0.18
        fab.layer.shadowRadius = 10
        fab.layer.shadowOffset = CGSize(width: 0, height: 6)
        fab.accessibilityLabel = "Connect New Workspace"
        fab.accessibilityIdentifier = "launcher_add_tenant_button"
        fab.addTarget(self, action: #selector(installBundle), for: .touchUpInside)
        view.addSubview(fab)
        NSLayoutConstraint.activate([
            fab.widthAnchor.constraint(equalToConstant: 60),
            fab.heightAnchor.constraint(equalToConstant: 60),
            fab.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
            fab.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -20)
        ])
    }

    private func buildEmptyState() {
        emptyState.translatesAutoresizingMaskIntoConstraints = false
        emptyState.axis = .vertical
        emptyState.alignment = .center
        emptyState.spacing = 10
        let icon = UIImageView(image: UIImage(
            systemName: "storefront",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 48, weight: .regular)
        ))
        icon.tintColor = Palette.onSurfaceVariant
        let title = UILabel()
        title.text = "No workspaces connected yet"
        title.font = Palette.font(16, .semibold)
        title.textColor = Palette.onSurface
        let detail = UILabel()
        detail.text = "Install a workspace bundle to render its DivKit SDUI surface."
        detail.font = Palette.font(13)
        detail.textColor = Palette.onSurfaceVariant
        detail.textAlignment = .center
        detail.numberOfLines = 0
        emptyState.addArrangedSubview(icon)
        emptyState.addArrangedSubview(title)
        emptyState.addArrangedSubview(detail)
        view.addSubview(emptyState)
        NSLayoutConstraint.activate([
            emptyState.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            emptyState.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            emptyState.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            emptyState.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24)
        ])
        emptyState.isHidden = true
    }

    // MARK: - Data

    private func reload() {
        AppEnvironment.shared.reload()
        entries = AppEnvironment.shared.entries
        failures = AppEnvironment.shared.failures
        heights.removeAll()
        subtitleLabel.text = failures.isEmpty
            ? "\(entries.count) workspaces ready"
            : "\(failures.count) bundles could not be loaded"
        let empty = visibleEntries.isEmpty
        emptyState.isHidden = !empty
        collection.isHidden = empty
        collection.reloadData()
        gridToggle.setImage(UIImage(
            systemName: isGridView ? "list.bullet" : "square.grid.2x2",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .regular)
        ), for: .normal)
    }

    private func unread(for entry: WorkspaceEntry) -> Int {
        let nowMillis = Int64(Date().timeIntervalSince1970 * 1000)
        let seeded = Engine.NotificationCenter.unreadCount(
            Engine.NotificationCenter.scoped(
                NotificationSeed.demo(nowMillis: nowMillis),
                workspaceId: entry.id
            )
        )
        return max(entry.unread, seeded)
    }

    @objc private func searchChanged() {
        query = searchField.text ?? ""
        collection.reloadData()
    }

    @objc private func toggleLayout() {
        isGridView.toggle()
        UserDefaults.standard.set(isGridView, forKey: "launcher_grid_view")
        heights.removeAll()
        collection.reloadData()
        gridToggle.setImage(UIImage(
            systemName: isGridView ? "list.bullet" : "square.grid.2x2",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .regular)
        ), for: .normal)
    }

    @objc private func showAbout() {
        present(UINavigationController(rootViewController: AboutViewController()), animated: true)
    }

    @objc private func showSettings() {
        let sheet = UIAlertController(title: "ApexClient", message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "About & support", style: .default) { [weak self] _ in
            self?.showAbout()
        })
        sheet.addAction(UIAlertAction(title: "Reload workspaces", style: .default) { [weak self] _ in
            self?.reload()
        })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.sourceView = settingsButton
        present(sheet, animated: true)
    }

    /// A QR or a workspace URL installs the bundle it names. The scanner is the same sink the
    /// `tools://scan` capability uses, so there is one camera path in the app.
    @objc private func scanCode() {
        guard let sink = NativeToolsSuite.liveScanSink else {
            presentMessage("Camera unavailable", "This device has no scanner host.")
            return
        }
        Task { @MainActor in
            guard let result = await sink() else { return }
            let value = result.rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if let url = URL(string: value), url.scheme?.hasPrefix("http") == true {
                install(url: url)
                return
            }
            UIPasteboard.general.string = value
            presentMessage(
                "Scanned \(value)",
                "Copied to the clipboard. Open the workspace's Share tab to install a signed bundle."
            )
        }
    }

    @objc private func installBundle() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        present(picker, animated: true)
    }

    private func install(url: URL) {
        WorkspaceInstaller.download(url, filesDir: AppEnvironment.shared.filesDir) { [weak self] message in
            self?.presentMessage("Install workspace", message)
            self?.reload()
        }
    }

    private func presentMessage(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    private func open(_ entry: WorkspaceEntry) {
        guard entry.isLicensed else {
            presentMessage("Workspace unavailable", "The offline licence for \(entry.title) has expired.")
            return
        }
        guard let session = AppEnvironment.shared.session(for: entry) else { return }
        navigationController?.pushViewController(WorkspaceViewController(session: session), animated: true)
    }

    private func settings(for entry: WorkspaceEntry) {
        let controller = WorkspaceSettingsViewController(
            workspaceTitle: entry.title,
            permissions: entry.tools
        )
        controller.onSave = { permissions in
            WorkspaceToolStore.save(permissions, workspaceId: entry.id)
            AppEnvironment.shared.reload()
            self.reload()
        }
        present(UINavigationController(rootViewController: controller), animated: true)
    }

    private func showCardMenu(_ entry: WorkspaceEntry) {
        let sheet = UIAlertController(title: entry.title, message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: "Workspace Settings", style: .default) { [weak self] _ in
            self?.settings(for: entry)
        })
        sheet.addAction(UIAlertAction(title: "Open Terminal", style: .default) { [weak self] _ in
            self?.open(entry)
        })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.sourceView = collection
        present(sheet, animated: true)
    }
}

// MARK: - Collection

extension LauncherViewController: UICollectionViewDataSource, UICollectionViewDelegateFlowLayout {
    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        visibleEntries.count
    }

    func collectionView(
        _ collectionView: UICollectionView,
        cellForItemAt indexPath: IndexPath
    ) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(
            withReuseIdentifier: WorkspaceGridCell.reuseIdentifier,
            for: indexPath
        )
        guard let workspace = cell as? WorkspaceGridCell else { return cell }
        let entry = visibleEntries[indexPath.item]
        workspace.configure(entry: entry, unread: unread(for: entry))
        workspace.onMenu = { [weak self] in self?.showCardMenu(entry) }
        return workspace
    }

    func collectionView(
        _ collectionView: UICollectionView,
        layout collectionViewLayout: UICollectionViewLayout,
        sizeForItemAt indexPath: IndexPath
    ) -> CGSize {
        let inset = flow.sectionInset.left + flow.sectionInset.right
        let available = collectionView.bounds.width - inset
        let width = isGridView ? floor((available - flow.minimumInteritemSpacing) / 2) : available
        guard width > 0 else { return CGSize(width: 160, height: 168) }
        let entry = visibleEntries[indexPath.item]
        let key = "\(entry.id)-\(isGridView)-\(Int(width))"
        let height = heights[key] ?? {
            let measured = WorkspaceGridCell.height(for: entry, unread: unread(for: entry), width: width)
            heights[key] = measured
            return measured
        }()
        return CGSize(width: width, height: height)
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: true)
        open(visibleEntries[indexPath.item])
    }
}

extension LauncherViewController: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { return }
        WorkspaceInstaller.installFile(url, filesDir: AppEnvironment.shared.filesDir) { [weak self] message in
            self?.presentMessage("Install workspace", message)
            self?.reload()
        }
    }
}

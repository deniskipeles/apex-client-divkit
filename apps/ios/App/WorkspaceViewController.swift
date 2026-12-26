import UIKit
import Engine

/// Hosts one workspace: renders the card's current page, runs its actions through the engine and
/// switches pages when the card navigates.
///
/// The card owns its screen — this controller adds only the terminal chrome the Android host
/// adds (a title, the tab bar the card declares and a Back button for a pushed tool card).
final class WorkspaceViewController: UIViewController {
    /// Replaced when Workspace Settings saves new tool permissions or an update is applied.
    private var session: WorkspaceSession
    private let scroll = UIScrollView()
    /// A pushed tool card gets a host-owned "Back" row.
    ///
    /// Android wraps every pushed card under a Back button, and this host hides the navigation bar
    /// the pill replaces, so without this row a tool card had no way out at all — the close button
    /// existed on a bar nobody could see.
    private let cardHeader = UIView()
    private var cardHeaderHeight: CGFloat { pushedCard == nil ? 0 : 44 }
    private let tabsBar = UIView()
    private let tabsStack = UIStackView()
    private var scrollBottom: NSLayoutConstraint?
    private let pillButton = UIButton(type: .custom)
    private let pillBar = UIView()
    private var pageId: String
    private var pushedCard: String?
    private var cardVariables: [String: String] = [:]
    private var body: UIView?
    /// Kept for the lifetime of `body`: its tap and input targets are held weakly.
    private var cardRenderer: CardRenderer?
    private var lastSheetId: String?

    init(session: WorkspaceSession) {
        self.session = session
        self.pageId = session.renderer.initialPage
        super.init(nibName: nil, bundle: nil)
        // A workspace is the whole screen: the Hub's Files/Notifications bar belongs to the
        // launcher, not to a card (Android renders the workspace above its bottom nav).
        hidesBottomBarWhenPushed = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // A workspace is its own app: the card owns the whole viewport and the chrome is the
        // standout pill, exactly as `PosTerminalTab` renders it on Android. No nav bar, no host
        // tab bar, no footer — a breadcrumb would be chrome the card did not author.
        navigationController?.setNavigationBarHidden(true, animated: animated)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Android draws the card below the status bar on the shell's light window and keeps the
        // dark canvas *behind the card* (`WorkspaceTheme.WorkspaceCanvas`). Filling the whole
        // view with the canvas put a dark band above a light-authored card, which read as the
        // host being in dark mode beside Android's light one.
        view.backgroundColor = Palette.background
        title = session.entry.title
        navigationItem.largeTitleDisplayMode = .never

        scroll.alwaysBounceVertical = true
        // The canvas, not `.clear`: a card's transparent regions fall through to the workspace
        // canvas on Android, so they must not fall through to the light shell here.
        scroll.backgroundColor = Palette.canvas
        scroll.accessibilityIdentifier = "workspace_card"
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        scrollBottom = scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollBottom!
        ])

        // A restore or a received workspace swapped the database behind this session, so the
        // host re-provisions instead of showing rows from the database that was replaced.
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(workspaceDataReplaced),
            name: .apexWorkspaceRestored,
            object: nil
        )

        // The workspace's own tabs are a bottom bar, not a control over the card: the card owns
        // the viewport and Android draws this bar under it (`sdui_nav`'s tab bar). A segmented
        // control pinned over the top covered the card's own header. The palette is Android's
        // default for a card that authors no `tab_*` chrome: a light bar over the card's surface.
        tabsBar.backgroundColor = Palette.canvasOnSurface
        let divider = UIView()
        divider.backgroundColor = UIColor(rgb: 0xE2E8F0)
        divider.translatesAutoresizingMaskIntoConstraints = false
        tabsBar.addSubview(divider)
        NSLayoutConstraint.activate([
            divider.leadingAnchor.constraint(equalTo: tabsBar.leadingAnchor),
            divider.trailingAnchor.constraint(equalTo: tabsBar.trailingAnchor),
            divider.topAnchor.constraint(equalTo: tabsBar.topAnchor),
            divider.heightAnchor.constraint(equalToConstant: 0.5)
        ])
        tabsBar.isHidden = true
        tabsBar.translatesAutoresizingMaskIntoConstraints = false
        tabsStack.axis = .horizontal
        tabsStack.distribution = .fillEqually
        tabsStack.translatesAutoresizingMaskIntoConstraints = false
        tabsBar.addSubview(tabsStack)
        view.addSubview(tabsBar)
        NSLayoutConstraint.activate([
            tabsBar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            tabsBar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            tabsBar.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            tabsStack.topAnchor.constraint(equalTo: tabsBar.topAnchor, constant: 6),
            tabsStack.leadingAnchor.constraint(equalTo: tabsBar.leadingAnchor, constant: 8),
            tabsStack.trailingAnchor.constraint(equalTo: tabsBar.trailingAnchor, constant: -8),
            tabsStack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -4),
            tabsStack.heightAnchor.constraint(equalToConstant: 48)
        ])

        // The collapsed pill (`WorkspaceStandoutPill`): a 56×20 bar at 65 % inside a 48 pt target.
        // Tapping it opens the workspace menu, which is what the Android app bar expands to.
        pillBar.backgroundColor = UIColor(rgb: 0x64748B).withAlphaComponent(0.65)
        pillBar.layer.cornerRadius = 10
        pillBar.layer.borderWidth = 1
        pillBar.layer.borderColor = UIColor(rgb: 0xCBD5E1).withAlphaComponent(0.65).cgColor
        pillBar.isUserInteractionEnabled = false
        pillBar.translatesAutoresizingMaskIntoConstraints = false
        pillButton.translatesAutoresizingMaskIntoConstraints = false
        pillButton.accessibilityIdentifier = "workspace_menu"
        pillButton.accessibilityLabel = "Workspace menu"
        pillButton.addSubview(pillBar)
        pillButton.menu = WorkspaceMenu.make(devChannel: AppEnvironment.shared.isDevChannel) { [weak self] action in
            self?.handle(menuAction: action)
        }
        pillButton.showsMenuAsPrimaryAction = true
        view.addSubview(pillButton)
        NSLayoutConstraint.activate([
            pillButton.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            pillButton.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            pillButton.widthAnchor.constraint(equalToConstant: 56),
            pillButton.heightAnchor.constraint(equalToConstant: 44),
            pillBar.centerXAnchor.constraint(equalTo: pillButton.centerXAnchor),
            pillBar.topAnchor.constraint(equalTo: pillButton.topAnchor, constant: 2),
            pillBar.widthAnchor.constraint(equalToConstant: 56),
            pillBar.heightAnchor.constraint(equalToConstant: 20)
        ])

        // The card comes from the bundle, so it draws before the database is touched: a slow or
        // failing schema import must not leave the screen blank.
        render()
        NSLog(
            "ApexClient workspace: opened %@ pages=%d initial=%@",
            session.entry.id,
            session.renderer.pageIds.count,
            session.renderer.initialPage
        )
        Task { [weak self] in
            guard let self else { return }
            NSLog("ApexClient workspace: provisioning %@", self.session.entry.id)
            do {
                try await self.session.provision()
            } catch {
                // A failed schema import used to be swallowed, which left a blank card with no
                // clue in the log. The harness reads these lines.
                NSLog("ApexClient workspace: provision failed %@", String(describing: error))
            }
            NSLog("ApexClient workspace: provisioned %@", self.session.entry.id)
            await MainActor.run {
                self.reloadTabs()
                self.render()
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutCard()
    }

    // MARK: - Rendering

    private func reloadTabs() {
        let items = session.renderer.tabs
        tabsStack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        guard !items.isEmpty else {
            tabsBar.isHidden = true
            scrollBottom?.constant = 0
            return
        }
        tabsBar.isHidden = false
        // The card scrolls above the bar, so the last row is never hidden behind it.
        scrollBottom?.constant = -(48 + 12)
        // The bar's chrome is card data (`sdui_nav` custom_props), never the shell palette: a
        // workspace that authored a white bar with green tabs rendered in the launcher's lavender.
        let style = session.renderer.tabStyle
        let tabVariables = session.variableSnapshot().merging(cardVariables) { _, new in new }
        let resolved = { (value: String, fallback: UIColor) -> UIColor in
            UIColor.fromCard(DivExpression.resolve(value, variables: tabVariables), fallback: fallback)
        }
        tabsBar.backgroundColor = resolved(style.background, Palette.canvasOnSurface)
        // With no card chrome the bar takes the shell's Material roles, which is what Android's
        // `sdui_nav` default does: onSurface ink on a surfaceVariant pill. Defaulting the active
        // tab to `primary` painted the customer and chama bars blue where Android is near-black.
        let active = resolved(style.active, Palette.onSurface)
        let inactive = resolved(style.inactive, Palette.onSurfaceVariant)
        let indicator = resolved(style.indicator, Palette.surfaceVariant)
        for tab in items {
            let button = WorkspaceTabButton(
                label: tab.label,
                symbol: tab.icon.isEmpty ? nil : IconSymbols.image(for: tab.icon, pointSize: 18),
                active: tab.id == pageId,
                activeColor: active,
                inactiveColor: inactive,
                indicatorColor: indicator,
                labelSize: style.labelSize > 0 ? CGFloat(style.labelSize) : 11
            )
            button.accessibilityIdentifier = "workspace_tab_\(tab.id)"
            button.isAccessibilityElement = true
            button.accessibilityLabel = tab.label
            button.tag = items.firstIndex(of: tab) ?? 0
            button.addTarget(self, action: #selector(tabTapped(_:)), for: .touchUpInside)
            tabsStack.addArrangedSubview(button)
        }
    }

    private func render() {
        // Card defaults first: a bundle shows its seeded title and counters before a tool runs.
        let variables = session.renderer.defaultVariables
            .merging(session.variableSnapshot()) { _, new in new }
            .merging(cardVariables) { _, new in new }
        let renderer = CardRenderer(
            variables: variables,
            onAction: { [weak self] action in self?.dispatch(action) },
            onInput: { [weak self] name, value in self?.setVariable(name, value) }
        )
        cardRenderer = renderer

        let document: JsonValue?
        if let pushedCard {
            document = session.renderer.renderCard(named: pushedCard, variables: variables)?.document
            navigationItem.leftBarButtonItem = UIBarButtonItem(
                barButtonSystemItem: .close,
                target: self,
                action: #selector(closePushedCard)
            )
        } else {
            let rendered = session.render(pageId: pageId, variables: cardVariables)
            document = rendered.document
            navigationItem.leftBarButtonItem = nil
            if let sheet = rendered.sheets.first(where: { $0.isVisible }),
               sheet.id != lastSheetId,
               viewIfLoaded?.window != nil,
               presentedViewController == nil {
                lastSheetId = sheet.id
                presentSheet(sheet)
            }
        }

        let div = document?["card"]?["states"]?.arrayValue?.first?["div"] ?? .object([])
        body?.removeFromSuperview()
        cardHeader.removeFromSuperview()
        if pushedCard != nil {
            cardHeader.backgroundColor = Palette.canvasSurface
            cardHeader.subviews.forEach { $0.removeFromSuperview() }
            cardHeader.frame = CGRect(x: 0, y: 0, width: scroll.bounds.width, height: cardHeaderHeight)
            let back = UIButton(type: .system)
            back.setTitle("Back", for: .normal)
            back.setImage(UIImage(systemName: "chevron.left"), for: .normal)
            back.tintColor = Palette.primary
            back.accessibilityIdentifier = "card_back"
            back.frame = CGRect(x: 8, y: 0, width: 96, height: cardHeaderHeight)
            back.contentHorizontalAlignment = .leading
            back.addTarget(self, action: #selector(closePushedCard), for: .touchUpInside)
            cardHeader.addSubview(back)
            scroll.addSubview(cardHeader)
        }
        let card = renderer.view(for: div)
        body = card
        scroll.addSubview(card)
        // The card is built after the controller's first layout pass, so adding it does not
        // schedule another one: without this the body keeps a zero frame and the screen is
        // blank even though the document rendered.
        view.setNeedsLayout()
        view.layoutIfNeeded()
        layoutCard()
        let width = scroll.bounds.width > 0 ? scroll.bounds.width : view.bounds.width
        let measured = card.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        NSLog(
            "ApexClient workspace: rendered %@ %dx%d items=%d body=%dx%d",
            pushedCard ?? pageId,
            Int(width),
            Int(measured.height),
            div["items"]?.arrayValue?.count ?? 0,
            Int(body?.frame.width ?? 0),
            Int(body?.frame.height ?? 0)
        )
    }

    private func layoutCard() {
        guard let body else { return }
        let width = scroll.bounds.width > 0 ? scroll.bounds.width : view.bounds.width
        guard width > 0 else { return }
        let measured = body.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        // A card fills its viewport, as it does on Android: sized to its content alone, the page
        // surface stopped at the last row and the root's dark background showed below it.
        let viewport = max(0, scroll.bounds.height - cardHeaderHeight)
        let height = max(measured, viewport)
        cardHeader.frame = CGRect(x: 0, y: 0, width: width, height: cardHeaderHeight)
        body.frame = CGRect(x: 0, y: cardHeaderHeight, width: width, height: height)
        scroll.contentSize = CGSize(width: width, height: height + cardHeaderHeight)
    }

    // MARK: - Actions

    private func dispatch(_ action: CardAction) {
        NSLog("ApexClient workspace: action %@", action.url.isEmpty ? "(typed)" : action.url)
        if let typed = action.typed {
            handleTyped(typed)
            return
        }
        let url = action.url
        guard !url.isEmpty else { return }

        if url.hasPrefix("app://noop") { return }
        if url.hasPrefix("div-action://set_variable") {
            handleSetVariable(url: url)
            return
        }
        if url.hasPrefix("nav://") {
            handleNavigation(url)
            return
        }

        Task { [weak self] in
            guard let self else { return }
            _ = await self.session.handle(url: url, payload: action.payload)
            await MainActor.run { self.render() }
        }
    }

    private func handleTyped(_ typed: JsonValue) {
        guard typed["type"]?.stringOrNull == "set_variable",
              let name = typed["variable_name"]?.stringOrNull else { return }
        let value = typed["value"]?["value"] ?? typed["value"] ?? .null
        let variables = session.variableSnapshot().merging(cardVariables) { _, new in new }
        let resolved = DivExpression.resolvePayload(value, variables: variables)
        setVariable(name, resolved.contentOrNull ?? "")
    }

    private func handleSetVariable(url: String) {
        guard let components = URLComponents(string: url) else { return }
        let name = components.queryItems?.first { $0.name == "name" }?.value
        let value = components.queryItems?.first { $0.name == "value" }?.value ?? ""
        guard let name else { return }
        setVariable(name, value)
    }

    /// `nav://push` opens one of the bundle's tool cards or switches page; `nav://pop` returns.
    /// The bundles name the target `card=`, `page=` or `id=` (`id=tool_local_db` for the tool
    /// card `local_db`), so all three resolve here.
    private func handleNavigation(_ url: String) {
        if url.contains("pop") {
            pushedCard = nil
            render()
            return
        }
        let components = URLComponents(string: url)
        let target = ["card", "page", "id"]
            .compactMap { name in components?.queryItems?.first { $0.name == name }?.value }
            .first
        guard let target else { return }
        let names = [target, target.hasPrefix("tool_") ? String(target.dropFirst("tool_".count)) : target]
        if let card = names.first(where: { session.renderer.renderCard(named: $0) != nil }) {
            pushedCard = card
        } else if session.renderer.pageIds.contains(target) {
            pushedCard = nil
            pageId = target
        } else {
            return
        }
        render()
    }

    /// Re-provisions the open workspace after a restore or an installed package. The database
    /// behind the session is new, so the cached card state is dropped rather than merged.
    @objc private func workspaceDataReplaced(_ note: Notification) {
        guard let id = note.object as? String, id == session.entry.id else { return }
        session.state.clear()
        cardVariables.removeAll()
        reloadTabs()
        render()
        let current = session
        Task { [weak self] in
            try? await current.provision()
            await MainActor.run {
                self?.reloadTabs()
                self?.render()
                self?.toast("Workspace data restored")
            }
        }
    }

    @objc private func closePushedCard() {
        pushedCard = nil
        render()
    }

    @objc private func tabTapped(_ sender: UIControl) {
        let index = sender.tag
        guard session.renderer.tabs.indices.contains(index) else { return }
        let tab = session.renderer.tabs[index]
        pageId = tab.id
        pushedCard = nil
        Task { [weak self] in
            guard let self else { return }
            await self.session.select(tab: tab)
            await MainActor.run {
                self.reloadTabs()
                self.render()
            }
        }
    }

    /// A scoped name (`user.cart_id`) lives in the shared bridge; a card-local name stays here.
    private func setVariable(_ name: String, _ value: String) {
        if WorkspaceVariableScope.isValid(name) {
            session.state.pushUpdate(name: name, value: .str(value))
        } else {
            cardVariables[name] = value
        }
    }

    // MARK: - Sheets and diagnostics

    private func presentSheet(_ sheet: WorkspaceSheet) {
        let controller = SheetViewController(sheet: sheet, session: session, cardVariables: cardVariables)
        controller.onDismiss = { [weak self] in self?.lastSheetId = nil }
        present(controller, animated: true)
    }

    // MARK: - Workspace menu

    private func handle(menuAction: WorkspaceMenuAction) {
        switch menuAction {
        case .settings: presentSettings()
        case .update: updateWorkspace()
        case .backup:
            present(
                UINavigationController(
                    rootViewController: WorkspaceBackupViewController(
                        workspaceId: session.entry.id,
                        workspaceTitle: session.entry.title
                    )
                ),
                animated: true
            )
        case .share:
            present(
                UINavigationController(
                    rootViewController: WorkspaceShareViewController(
                        workspaceId: session.entry.id,
                        workspaceTitle: session.entry.title,
                        workspaceKey: session.entry.workspaceKey
                    )
                ),
                animated: true
            )
        case .reset: confirmResetWorkspace()
        case .files: openFiles()
        case .notifications:
            // Scoped to the open workspace: this is that workspace's feed, not the Hub's.
            navigationController?.pushViewController(
                NotificationsViewController(
                    workspaceId: session.entry.id,
                    workspaceTitle: session.entry.title
                ),
                animated: true
            )
        case .about:
            present(UINavigationController(rootViewController: AboutViewController()), animated: true)
        case .diagnostics: showDiagnostics()
        case .exit: navigationController?.popToRootViewController(animated: true)
        }
    }

    private func presentSettings() {
        let settings = WorkspaceSettingsViewController(
            workspaceTitle: session.entry.title,
            permissions: session.entry.tools
        )
        settings.onSave = { [weak self] permissions in self?.applyTools(permissions) }
        present(UINavigationController(rootViewController: settings), animated: true)
    }

    /// Saves the toggles and rebuilds the session from the entry that carries them, so the
    /// router enforces the new capability set immediately.
    private func applyTools(_ permissions: WorkspaceToolPermissions) {
        let entry = session.entry.withTools(permissions)
        WorkspaceToolStore.save(permissions, workspaceId: entry.id)
        AppEnvironment.shared.replaceEntry(entry)
        guard let updated = AppEnvironment.shared.session(for: entry) else { return }
        adopt(updated)
        toast("Tools updated for \(entry.title)")
    }

    /// Reset drops the workspace's database, so it asks first — the same rule Android's
    /// `Reset Workspace` follows with `ConfirmActionDialog`.
    private func confirmResetWorkspace() {
        let alert = UIAlertController(
            title: "Reset workspace?",
            message: "\"\(session.entry.title)\" will be cleared: its local database, records and "
                + "offline cache are deleted and the bundle's baseline schema is restored. "
                + "This cannot be undone.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Reset workspace", style: .destructive) { [weak self] _ in
            self?.resetWorkspace()
        })
        present(alert, animated: true)
    }

    /// Clears the cached card state and re-imports the schema, the same recovery the Android
    /// Reset Workspace action performs.
    private func resetWorkspace() {
        session.state.clear()
        cardVariables.removeAll()
        reloadTabs()
        render()
        let current = session
        Task { [weak self] in
            try? await current.provision()
            await MainActor.run {
                self?.reloadTabs()
                self?.render()
                self?.toast("Workspace reset")
            }
        }
    }

    private func openFiles() {
        let sandbox = AppEnvironment.shared.filesDir
            .appendingPathComponent(WorkspaceRepository.IMPORT_ROOT, isDirectory: true)
            .appendingPathComponent(session.entry.id, isDirectory: true)
        navigationController?.pushViewController(
            FilesViewController(directory: sandbox.path, workspaceId: session.entry.id),
            animated: true
        )
    }

    private func adopt(_ updated: WorkspaceSession) {
        session = updated
        pageId = updated.renderer.initialPage
        pushedCard = nil
        reloadTabs()
        render()
        Task { [weak self] in
            try? await updated.provision()
            await MainActor.run {
                self?.reloadTabs()
                self?.render()
            }
        }
    }

    private func updateWorkspace() {
        let entry = session.entry
        guard let base = WorkspaceUpdate.endpoint(
            manifest: entry.bundle.manifest,
            gatewayUrl: AppEnvironment.shared.gatewayUrl
        ) else {
            presentAlert(
                title: "Update unavailable",
                message: "This workspace publishes no update endpoint. Set its manifest urls.updates.baseUrl or the build's gateway URL."
            )
            return
        }
        let slug = WorkspaceUpdate.slug(manifest: entry.bundle.manifest)
        navigationItem.prompt = "Checking for updates…"
        Task { [weak self] in
            guard let self else { return }
            do {
                let data = try await WorkspaceUpdate.download(base: base, slug: slug)
                try self.installUpdate(data)
                await MainActor.run {
                    self.navigationItem.prompt = nil
                    AppEnvironment.shared.reload()
                    if let refreshed = AppEnvironment.shared.entries.first(where: { $0.id == entry.id }),
                       let updated = AppEnvironment.shared.session(for: refreshed) {
                        self.adopt(updated)
                        self.toast("Workspace updated to \(refreshed.versionLabel)")
                    }
                }
            } catch {
                await MainActor.run {
                    self.navigationItem.prompt = nil
                    self.presentAlert(title: "Update failed", message: String(describing: error))
                }
            }
        }
    }

    /// A sealed `APXW` container goes through the licence-checked store; the dev channel's
    /// plaintext `index.json` is written as the folder's update document.
    private func installUpdate(_ data: Data) throws {
        let filesDir = AppEnvironment.shared.filesDir
        if WorkspaceCipher.isEncrypted(data) {
            guard let key = try? WorkspaceCipher.key(from: AppEnvironment.shared.bundleKey) else {
                throw WorkspaceFormatError("this build has no workspace key, so a sealed update cannot be installed")
            }
            _ = try WorkspaceUpdate.store(
                container: data,
                key: key,
                filesDir: filesDir,
                appId: WorkspaceProvisioner.currentAppId
            )
            return
        }
        let bundle = try WorkspaceBundleCodec.decodeAny(String(decoding: data, as: UTF8.self))
        guard !bundle.id.isEmpty else { throw WorkspaceFormatError("update has no workspace id") }
        let dir = WorkspaceUpdate.folder(bundle.id, filesDir: filesDir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try data.write(to: dir.appendingPathComponent(WorkspaceUpdate.INDEX), options: .atomic)
        let record: JsonValue = .object([
            ("versionLabel", .string(bundle.versionLabel)),
            ("appliedAt", .int(Int64(Date().timeIntervalSince1970 * 1000))),
            ("source", .string("gateway"))
        ])
        try record.serialized.data(using: .utf8)?
            .write(to: dir.appendingPathComponent(WorkspaceUpdate.MANIFEST), options: .atomic)
    }

    private func presentAlert(title: String, message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .cancel))
        present(alert, animated: true)
    }

    private func toast(_ message: String) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        present(alert, animated: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { alert.dismiss(animated: true) }
    }

    @objc private func showDiagnostics() {
        let entry = session.entry
        let message = [
            "Revision: \(entry.versionLabel)",
            "Origin: \(entry.origin)",
            "Terminal: \(entry.terminal)",
            "Client: \(entry.clientId.isEmpty ? "—" : entry.clientId)",
            "Workspace key: \(entry.workspaceKey.isEmpty ? "—" : entry.workspaceKey)",
            "Capabilities: \(entry.capabilities.sorted().joined(separator: ", "))"
        ].joined(separator: "\n")
        let alert = UIAlertController(title: "Developer diagnostics", message: message, preferredStyle: .actionSheet)
        alert.addAction(UIAlertAction(title: "Close", style: .cancel))
        if let popover = alert.popoverPresentationController {
            popover.barButtonItem = navigationItem.rightBarButtonItem
        }
        present(alert, animated: true)
    }
}

/// A card that renders as a sheet (`bottom_sheet`): the engine lifts it out of the page and the
/// host presents it while `isVisible`.
final class SheetViewController: UIViewController {
    private let sheet: WorkspaceSheet
    private let session: WorkspaceSession
    private let cardVariables: [String: String]
    /// Kept for the lifetime of the sheet's body: the renderer is the gestures' weak target.
    private var cardRenderer: CardRenderer?
    var onDismiss: (() -> Void)?

    init(sheet: WorkspaceSheet, session: WorkspaceSession, cardVariables: [String: String]) {
        self.sheet = sheet
        self.session = session
        self.cardVariables = cardVariables
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = sheet.title

        let variables = session.variableSnapshot().merging(cardVariables) { _, new in new }
        let renderer = CardRenderer(
            variables: variables,
            onAction: { [weak self] action in self?.dispatch(action) },
            onInput: { [weak self] name, value in self?.setVariable(name, value) }
        )
        self.cardRenderer = renderer
        let div = sheet.document["card"]?["states"]?.arrayValue?.first?["div"] ?? .object([])
        let body = renderer.view(for: div)
        body.frame = CGRect(x: 0, y: 60, width: view.bounds.width, height: view.bounds.height - 60)
        body.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(body)

        let closeButton = UIButton(type: .system)
        closeButton.setTitle("Close", for: .normal)
        closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)
        closeButton.frame = CGRect(x: 16, y: 20, width: 80, height: 32)
        view.addSubview(closeButton)
    }

    @objc private func close() {
        onDismiss?()
        dismiss(animated: true)
    }

    private func dispatch(_ action: CardAction) {
        for dismiss in sheet.dismissActions where dismiss["url"]?.stringOrNull == action.url {
            close()
            return
        }
        Task { [weak self] in
            guard let self else { return }
            _ = await self.session.handle(url: action.url, payload: action.payload)
            await MainActor.run { self.close() }
        }
    }

    private func setVariable(_ name: String, _ value: String) {
        if WorkspaceVariableScope.isValid(name) {
            session.state.pushUpdate(name: name, value: .str(value))
        }
    }
}

/// One entry of the workspace's bottom bar: the icon over its label, with the pill Android draws
/// behind the active tab's icon.
final class WorkspaceTabButton: UIControl {
    private let pill = UIView()
    private let icon = UIImageView()
    private let label = UILabel()
    private var isActive = false

    private let activeColor: UIColor
    private let inactiveColor: UIColor

    init(
        label text: String,
        symbol: UIImage?,
        active: Bool,
        activeColor: UIColor,
        inactiveColor: UIColor,
        indicatorColor: UIColor,
        labelSize: CGFloat
    ) {
        self.activeColor = activeColor
        self.inactiveColor = inactiveColor
        super.init(frame: .zero)
        isActive = active
        pill.layer.cornerRadius = 12
        pill.backgroundColor = indicatorColor
        pill.translatesAutoresizingMaskIntoConstraints = false
        addSubview(pill)

        icon.image = symbol?.withRenderingMode(.alwaysTemplate)
        icon.contentMode = .scaleAspectFit
        icon.translatesAutoresizingMaskIntoConstraints = false
        addSubview(icon)

        label.text = text
        label.font = Palette.font(labelSize, active ? .semibold : .regular)
        label.textAlignment = .center
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.8
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)

        NSLayoutConstraint.activate([
            icon.topAnchor.constraint(equalTo: topAnchor, constant: 2),
            icon.centerXAnchor.constraint(equalTo: centerXAnchor),
            icon.widthAnchor.constraint(equalToConstant: 22),
            icon.heightAnchor.constraint(equalToConstant: 22),
            pill.centerXAnchor.constraint(equalTo: icon.centerXAnchor),
            pill.centerYAnchor.constraint(equalTo: icon.centerYAnchor),
            pill.widthAnchor.constraint(equalToConstant: 40),
            pill.heightAnchor.constraint(equalToConstant: 24),
            label.topAnchor.constraint(equalTo: icon.bottomAnchor, constant: 1),
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 2),
            label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -2)
        ])
        applyColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.6 : 1 }
    }

    private func applyColors() {
        pill.isHidden = !isActive
        icon.tintColor = isActive ? activeColor : inactiveColor
        label.textColor = isActive ? activeColor : inactiveColor
    }
}

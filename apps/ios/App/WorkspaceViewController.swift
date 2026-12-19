import UIKit
import Engine

/// Hosts one workspace: renders the card's current page, runs its actions through the engine and
/// switches pages when the card navigates.
///
/// The card owns its screen — this controller adds only the terminal chrome the Android host
/// adds (a title, the tab bar the card declares and a Back button for a pushed tool card).
final class WorkspaceViewController: UIViewController {
    private let session: WorkspaceSession
    private let scroll = UIScrollView()
    private let tabs = UISegmentedControl(items: [])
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
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = session.entry.title
        navigationItem.largeTitleDisplayMode = .never

        scroll.alwaysBounceVertical = true
        scroll.accessibilityIdentifier = "workspace_card"
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        tabs.accessibilityIdentifier = "workspace_tabs"
        tabs.addTarget(self, action: #selector(tabChanged), for: .valueChanged)
        navigationItem.titleView = tabs
        let diagnostics = UIBarButtonItem(
            image: UIImage(systemName: "info.circle"),
            style: .plain,
            target: self,
            action: #selector(showDiagnostics)
        )
        diagnostics.accessibilityIdentifier = "workspace_diagnostics"
        navigationItem.rightBarButtonItem = diagnostics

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
        tabs.removeAllSegments()
        guard !items.isEmpty else {
            tabs.isHidden = true
            return
        }
        tabs.isHidden = false
        for (index, tab) in items.enumerated() {
            tabs.insertSegment(withTitle: tab.label, at: index, animated: false)
            if tab.id == pageId { tabs.selectedSegmentIndex = index }
        }
    }

    private func render() {
        let variables = session.variableSnapshot().merging(cardVariables) { _, new in new }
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
        let card = renderer.view(for: div)
        body = card
        scroll.addSubview(card)
        // The card is built after the controller's first layout pass, so adding it does not
        // schedule another one: without this the body keeps a zero frame and the screen is
        // blank even though the document rendered.
        view.setNeedsLayout()
        view.layoutIfNeeded()
        layoutCard()
        let labels = Self.labels(in: card)
        NSLog(
            "ApexClient workspace: card %@ labels=%d first=%@",
            String(describing: type(of: card)),
            labels.count,
            labels.first.map { "\($0.text ?? "") @\(NSCoder.string(for: $0.frame))" } ?? "none"
        )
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

    private static func labels(in view: UIView) -> [UILabel] {
        var out: [UILabel] = []
        for child in view.subviews {
            if let label = child as? UILabel { out.append(label) }
            out.append(contentsOf: labels(in: child))
        }
        return out
    }

    private func layoutCard() {
        guard let body else { return }
        let width = scroll.bounds.width > 0 ? scroll.bounds.width : view.bounds.width
        guard width > 0 else { return }
        let height = body.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        body.frame = CGRect(x: 0, y: 0, width: width, height: height)
        scroll.contentSize = CGSize(width: width, height: height)
        let labels = Self.labels(in: body)
        for label in labels where label.frame.height < 1 || label.frame.width < 1 {
            NSLog(
                "ApexClient workspace: unmeasured %@ %@ in %@",
                String(describing: type(of: label)),
                label.text ?? "",
                NSCoder.string(for: label.superview?.frame ?? .zero)
            )
        }
        NSLog(
            "ApexClient workspace: laid out %dx%d labels=%d first=%@",
            Int(width),
            Int(height),
            labels.count,
            labels.first.map { "\($0.text ?? "") @\(NSCoder.string(for: $0.frame))" } ?? "none"
        )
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

    @objc private func closePushedCard() {
        pushedCard = nil
        render()
    }

    @objc private func tabChanged() {
        let index = tabs.selectedSegmentIndex
        guard session.renderer.tabs.indices.contains(index) else { return }
        let tab = session.renderer.tabs[index]
        pageId = tab.id
        pushedCard = nil
        Task { [weak self] in
            guard let self else { return }
            await self.session.select(tab: tab)
            await MainActor.run { self.render() }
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

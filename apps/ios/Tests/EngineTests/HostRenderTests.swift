import XCTest
@testable import Engine

/// What the iOS host does with a bundle: load it, provision its collections, render the hub and
/// every tab, and resolve the card's expressions. It runs on Linux, so a card that would render
/// blank on the handset fails here instead.
final class HostRenderTests: XCTestCase {
    private static let devServer = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("dev-server/client/public/workspaces")

    private static let slugs = [
        "acme-pos", "owner-pos", "motorbike", "chama-ledger", "client-1-pos", "customer-pos"
    ]

    private let supportedTypes: Set<String> = [
        "container", "box", "wrap_content", "grid", "text", "image", "input", "text_input",
        "gallery", "pager", "state", "separator", "delimiter"
    ]

    private func session(for slug: String) throws -> WorkspaceSession {
        let root = Self.devServer.appendingPathComponent(slug)
        let repository = WorkspaceRepository(
            mode: WorkspaceRepository.MODE_DEV,
            source: DirectoryWorkspaceSource(root: root),
            packagedRoot: ""
        )
        let bundle = try repository.load("")
        let manager = WorkspaceManager(rootDir: NSTemporaryDirectory() + "host-" + slug, useMemory: true)
        return WorkspaceSession(entry: WorkspaceCatalog.entry(for: bundle, appKey: "", deviceId: ""), manager: manager)
    }

    func testEveryDevBundleRendersSupportedNodes() throws {
        for slug in Self.slugs {
            let session = try session(for: slug)
            try awaitProvision(session)

            var documents = [session.render().document]
            for pageId in session.renderer.pageIds {
                documents.append(session.render(pageId: pageId).document)
            }
            for name in session.entry.bundle.cardNames {
                if let card = session.renderer.renderCard(named: name) {
                    documents.append(card.document)
                }
            }

            for document in documents {
                for node in Self.nodes(document) {
                    let type = node["type"]?.stringOrNull ?? "container"
                    XCTAssertTrue(
                        supportedTypes.contains(type),
                        "\(slug) renders a `\(type)` node the host cannot draw"
                    )
                }
            }
        }
    }

    /// Provisioning into a real file, which is what the handset does: the workspace screen hung
    /// on an in-memory-only test and rendered nothing.
    func testProvisionIntoAFileDatabase() throws {
        for slug in Self.slugs {
            let root = Self.devServer.appendingPathComponent(slug)
            let repository = WorkspaceRepository(
                mode: WorkspaceRepository.MODE_DEV,
                source: DirectoryWorkspaceSource(root: root),
                packagedRoot: ""
            )
            let bundle = try repository.load("")
            let directory = NSTemporaryDirectory() + "file-" + slug + "-" + UUID().uuidString
            let manager = WorkspaceManager(rootDir: directory)
            let session = WorkspaceSession(
                entry: WorkspaceCatalog.entry(for: bundle, appKey: "", deviceId: ""),
                manager: manager
            )
            let provisioned = expectation(description: "provision \(slug)")
            Task {
                do {
                    try await session.provision()
                } catch {
                    XCTFail("\(slug) provision failed: \(error)")
                }
                provisioned.fulfill()
            }
            wait(for: [provisioned], timeout: 30)

            let document = session.render().document
            XCTAssertFalse(Self.nodes(document).isEmpty, "\(slug) rendered no nodes")
            try? FileManager.default.removeItem(atPath: directory)
        }
    }

    /// The hub splices the bundle's tool catalogue into the flagged container, so every tool card
    /// is reachable from the landing screen (Android's `DemoCardRepository.hubCard` does the same).
    /// The catalog panel is built at render time, so it never passes through the bundle
    /// normaliser: it must ship DivKit's expanded dialect (`background` + row margins) or DivKit
    /// paints no panel while the rows keep their own colour.
    /// The tab bar's chrome is card data. It used to be painted from the shell palette, so the
    /// motorbike hub's white bar with green tabs rendered in the launcher's lavender.
    func testNavStyleComesFromTheCard() throws {
        let session = try session(for: "motorbike")
        let style = session.renderer.tabStyle
        XCTAssertEqual(style.background, "#FFFFFF")
        XCTAssertEqual(style.active, "#059669")
        XCTAssertEqual(style.inactive, "#64748B")
        XCTAssertEqual(style.indicator, "#ECFDF5")
        XCTAssertEqual(style.labelSize, 11)
    }

    func testCatalogPanelUsesTheExpandedDialect() throws {
        let session = try session(for: "acme-pos")
        let document = session.render().document
        // The spliced rows are `custom button` blocks in the bundle and the transform rewrites
        // them into standard nodes, so the panel is the container whose rows link into a tool.
        // The hub's hero carries a couple of quick actions, so the catalogue is the one with many.
        func toolLinks(_ container: JsonValue) -> [JsonValue] {
            (container["items"]?.arrayValue ?? []).filter {
                $0["action"]?["url"]?.stringOrNull?.hasPrefix("nav://push?id=tool_") == true
            }
        }
        guard let panel = Self.containers(in: document).first(where: { toolLinks($0).count >= 5 }) else {
            return XCTFail("the hub has no catalog container")
        }
        XCTAssertNil(panel["background_color"])
        XCTAssertNil(panel["item_spacing"])
        XCTAssertEqual(panel["background"]?.arrayValue?.first?["color"]?.stringOrNull, "#FFFFFF")
        let items = panel["items"]?.arrayValue ?? []
        XCTAssertGreaterThan(items.count, 2)
        let rows = toolLinks(panel)
        XCTAssertGreaterThan(rows.count, 5)
        for row in rows {
            XCTAssertEqual(row["margins"]?["top"]?.intOrNull, 12, "row has no 12pt gap")
        }
    }

    func testHubSplicesTheToolCatalog() throws {
        for slug in Self.slugs {
            let session = try session(for: slug)
            guard let entries = session.entry.bundle.catalog?["entries"]?.arrayValue, !entries.isEmpty,
                  session.renderer.pages.contains(where: { $0.body["tool_catalog_after"] != nil }) else {
                continue
            }
            let document = session.render().document
            let urls = Set(Self.urls(in: document))
            for entry in entries {
                guard let file = entry["file"]?.stringOrNull else { continue }
                XCTAssertTrue(
                    urls.contains("nav://push?id=tool_\(file)"),
                    "\(slug) hub does not link to the \(file) tool card"
                )
            }
        }
    }

    /// Every `nav://push` a rendered document carries must name a tool card or a page the
    /// renderer can produce: the host resolves `card=`, `page=` and `id=` (with the bundles'
    /// `tool_` prefix), and a target that resolves nowhere is a tap that does nothing.
    func testEveryNavActionResolves() throws {
        for slug in Self.slugs {
            let session = try session(for: slug)
            try awaitProvision(session)

            var documents = [session.render().document]
            for pageId in session.renderer.pageIds {
                documents.append(session.render(pageId: pageId).document)
            }
            for name in session.entry.bundle.cardNames {
                if let card = session.renderer.renderCard(named: name) {
                    documents.append(card.document)
                }
            }

            for document in documents {
                for url in Self.urls(in: document) where url.hasPrefix("nav://push") {
                    let target = Self.navTarget(url)
                    guard let target else {
                        XCTFail("\(slug) has \(url) without a target")
                        continue
                    }
                    let names = [target, target.hasPrefix("tool_") ? String(target.dropFirst(5)) : target]
                    let resolves = names.contains { session.renderer.renderCard(named: $0) != nil }
                        || session.renderer.pageIds.contains(target)
                    XCTAssertTrue(resolves, "\(slug) navigates to \(url), which names nothing")
                }
            }
        }
    }

    /// The card or page a `nav://push` URL names (`card=`, `page=` or `id=`).
    static func navTarget(_ url: String) -> String? {
        guard let mark = url.firstIndex(of: "?") else { return nil }
        let query = url[url.index(after: mark)...]
        for pair in query.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1)
            guard parts.count == 2 else { continue }
            let key = String(parts[0])
            if key == "card" || key == "page" || key == "id" { return String(parts[1]) }
        }
        return nil
    }

    static func urls(in value: JsonValue) -> [String] {
        if let items = value.arrayValue { return items.flatMap { urls(in: $0) } }
        guard let pairs = value.objectPairs else { return [] }
        var out: [String] = []
        for (key, child) in pairs {
            if key == "url", let url = child.stringOrNull { out.append(url) }
            out.append(contentsOf: urls(in: child))
        }
        return out
    }

    /// Every `@{…}` a card carries must resolve against the workspace's own variables: a blank
    /// label on the handset is a missing function in the host evaluator.
    func testEveryCardExpressionResolves() throws {
        for slug in Self.slugs {
            let session = try session(for: slug)
            try awaitProvision(session)

            var documents = [session.render().document]
            for pageId in session.renderer.pageIds {
                documents.append(session.render(pageId: pageId).document)
            }
            for name in session.entry.bundle.cardNames {
                if let card = session.renderer.renderCard(named: name) {
                    documents.append(card.document)
                }
            }

            let variables = session.variableSnapshot()
            for document in documents {
                for node in Self.nodes(document) {
                    for key in ["text", "hint_text", "image_url"] {
                        guard let text = node[key]?.stringOrNull, text.contains("@{") else { continue }
                        let resolved = DivExpression.resolve(text, variables: variables)
                        XCTAssertFalse(
                            resolved.contains("@{"),
                            "\(slug): `\(text)` did not resolve (got `\(resolved)`)"
                        )
                    }
                    for action in node["actions"]?.arrayValue ?? [] {
                        guard let url = action["url"]?.stringOrNull, url.contains("@{") else { continue }
                        XCTAssertFalse(
                            DivExpression.resolve(url, variables: variables).contains("@{"),
                            "\(slug): action `\(url)` did not resolve"
                        )
                    }
                }
            }
        }
    }

    func testHubPagesAndTabsArePresent() throws {
        let session = try session(for: "motorbike")
        XCTAssertEqual(session.renderer.initialPage, "home")
        XCTAssertEqual(session.renderer.tabs.map(\.id), ["home", "trip", "history", "expenses"])
        XCTAssertTrue(session.renderer.tabs.allSatisfy { !$0.label.isEmpty })
    }

    func testToolCardsRender() throws {
        let session = try session(for: "owner-pos")
        let names = session.entry.bundle.cardNames
        XCTAssertFalse(names.isEmpty, "owner-pos ships tool cards")
        for name in names {
            let card = session.renderer.renderCard(named: name)
            XCTAssertNotNil(card, "tool card \(name) does not render")
        }
    }

    // MARK: - Helpers

    private func awaitProvision(_ session: WorkspaceSession) throws {
        let expectation = expectation(description: "provision")
        Task {
            try? await session.provision()
            expectation.fulfill()
        }
        wait(for: [expectation], timeout: 30)
    }

    /// Every node in a rendered document. Objects that carry a `type` only as a style or query
    /// tag (`{type: solid}`, `{type: match_parent}`) are skipped, as are query documents.
    static func nodes(_ value: JsonValue) -> [JsonValue] {
        if let items = value.arrayValue {
            return items.flatMap { nodes($0) }
        }
        guard let pairs = value.objectPairs else { return [] }
        let dictionary = Dictionary(pairs, uniquingKeysWith: { first, _ in first })
        var out: [JsonValue] = []
        if let type = dictionary["type"]?.stringOrNull,
           ["container", "box", "wrap_content", "grid", "text", "image", "input", "text_input",
            "gallery", "pager", "state", "separator", "delimiter"].contains(type) {
            out.append(value)
        }
        for (key, child) in pairs where !nonNodeKeys.contains(key) {
            out.append(contentsOf: nodes(child))
        }
        return out
    }

    /// `item.total` is a prefix of `item.total_display`, and the row template is substituted
    /// field by field; whichever name a dictionary yielded first won, so the receipt list drew
    /// its amounts on one run and `KES` alone on the next.
    func testRowSubstitutionPrefersTheLongestFieldName() {
        let row: [String: JsonValue] = [
            "total": .double(12.4),
            "total_display": .string("12.40"),
            "order_id": .string("1")
        ]
        XCTAssertEqual(
            RowSubstitution.substitute("KES @{item.total_display}", row: row),
            "KES @{'12.40'}"
        )
        XCTAssertEqual(
            RowSubstitution.substitute("KES @{item.total}", row: row),
            "KES @{12.4}"
        )
        XCTAssertEqual(
            RowSubstitution.substitute("Order #@{item.order_id}", row: row),
            "Order #@{'1'}"
        )
    }

    /// A `button` follows the Compose block: the glyph and the label are centred together, and a
    /// card that asks for `left` keeps the start alignment (the tool catalog's list rows).
    func testButtonsCentreTheirContents() throws {
        XCTAssertEqual(DivCardRenderer.ButtonLayout.textAlignment(.object([])), "center")
        XCTAssertEqual(
            DivCardRenderer.ButtonLayout.textAlignment(.object([
                ("text_alignment_horizontal", .string("left"))
            ])),
            "left"
        )
        XCTAssertEqual(
            DivCardRenderer.ButtonLayout.textAlignment(.object([
                ("text_alignment_horizontal", .string("start"))
            ])),
            "left"
        )

        // Both the hub's six buttons and the tool catalog's list rows carry a tinted glyph. The
        // rows the card authored `left` (the catalog) keep the start alignment; the buttons that
        // authored none centre. Either way the labels column must wrap, not fill the row.
        let session = try session(for: "acme-pos")
        try awaitProvision(session)
        let document = session.render().document
        var centered = 0
        var startAligned = 0
        for row in Self.containers(in: document) where row["orientation"]?.stringOrNull == "horizontal" {
            let items = row["items"]?.arrayValue ?? []
            guard items.contains(where: { $0["type"]?.stringOrNull == "image" && $0["tint_color"] != nil })
            else { continue }
            guard let column = items.first(where: {
                $0["type"]?.stringOrNull == "container" && $0["orientation"]?.stringOrNull == "vertical"
            }) else { continue }
            XCTAssertEqual(column["width"]?["type"]?.stringOrNull, "wrap_content")
            let alignment = row["content_alignment_horizontal"]?.stringOrNull
            let expectedLabelAlignment = alignment == "start" ? "left" : "center"
            for label in column["items"]?.arrayValue ?? [] {
                XCTAssertEqual(label["text_alignment_horizontal"]?.stringOrNull, expectedLabelAlignment)
            }
            if alignment == "center" { centered += 1 } else { startAligned += 1 }
        }
        XCTAssertGreaterThan(centered, 0, "no hub icon button centred its glyph and label")
        XCTAssertGreaterThan(startAligned, 0, "the catalog's authored left alignment was lost")
    }

    /// Every container node in a document, depth-first.
    private static func containers(in node: JsonValue) -> [JsonValue] {
        var out: [JsonValue] = []
        if let pairs = node.objectPairs {
            if node["type"]?.stringOrNull == "container" { out.append(node) }
            for (_, value) in pairs { out.append(contentsOf: containers(in: value)) }
        } else if let array = node.arrayValue {
            for value in array { out.append(contentsOf: containers(in: value)) }
        }
        return out
    }

    private static let nonNodeKeys: Set<String> = [
        "variables", "width", "height", "background", "border", "margins", "paddings",
        "action", "actions", "typed", "payload", "options", "select", "filter", "output",
        "queries", "join", "params", "aggregate", "groupBy", "orderBy", "window", "unionAll"
    ]
}

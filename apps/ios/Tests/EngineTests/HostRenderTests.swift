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

    private static let nonNodeKeys: Set<String> = [
        "variables", "width", "height", "background", "border", "margins", "paddings",
        "action", "actions", "typed", "payload", "options", "select", "filter", "output",
        "queries", "join", "params", "aggregate", "groupBy", "orderBy", "window", "unionAll"
    ]
}

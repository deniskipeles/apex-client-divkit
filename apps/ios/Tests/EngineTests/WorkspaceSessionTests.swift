import XCTest
@testable import Engine

final class WorkspaceSessionTests: XCTestCase {
    func makeSession(_ slug: String) throws -> (WorkspaceSession, WorkspaceManager, URL) {
        let bundle = try WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: WorkspaceBundleTests.devServer.appendingPathComponent(slug)),
            origin: "bundle"
        )
        let entry = WorkspaceCatalog.entry(
            for: bundle,
            appKey: "apex-dev-gateway-fixture",
            deviceId: "ios-test-device"
        )
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        let manager = WorkspaceManager(rootDir: temp.path)
        let session = WorkspaceSession(entry: entry, manager: manager, state: EngineState())
        return (session, manager, temp)
    }

    func testProvisionImportsCollectionsAndSeedRows() async throws {
        let (session, manager, temp) = try makeSession("motorbike")
        defer { try? FileManager.default.removeItem(at: temp) }

        try await session.provision()

        let engine = ApexKitDatabaseEngine(driver: manager.getDriver(session.entry.id))
        XCTAssertEqual(engine.countRecords("routes"), 5)
        XCTAssertEqual(engine.countRecords("trips"), 0)
        XCTAssertEqual(engine.countRecords("expenses"), 0)

        // A second provision updates the schema in place: seeds are not duplicated and the
        // existing rows survive (INSERT OR REPLACE used to cascade-delete them).
        try await session.provision()
        XCTAssertEqual(engine.countRecords("routes"), 5)
    }

    func testProvisionKeepsUserRowsAcrossSchemaImport() async throws {
        let (session, manager, temp) = try makeSession("motorbike")
        defer { try? FileManager.default.removeItem(at: temp) }
        try await session.provision()

        let engine = ApexKitDatabaseEngine(driver: manager.getDriver(session.entry.id))
        let id = try engine.insertRecord("routes", data: .object([
            ("label", .string("Depot -> Airport")),
            ("use_count", .int(1)),
            ("last_fare", .int(75))
        ]))
        XCTAssertFalse(id.isEmpty)

        try await session.provision()
        XCTAssertEqual(engine.countRecords("routes"), 6)
        let stored = engine.queryRecords("routes").first { $0.id == id }
        XCTAssertEqual(stored?.data["label"]?.stringOrNull, "Depot -> Airport")
    }

    func testSessionRendersPagesAndTabActionsRefreshState() async throws {
        let (session, _, temp) = try makeSession("motorbike")
        defer { try? FileManager.default.removeItem(at: temp) }
        try await session.provision()

        let render = session.render()
        XCTAssertEqual(render.pageIds, ["home", "trip", "history", "expenses"])
        XCTAssertEqual(render.pageId, "home")
        XCTAssertEqual(render.tabs.map(\.id), ["home", "trip", "history", "expenses"])
        XCTAssertTrue(session.render(pageId: "trip").watchedVariables.contains("user.route_preview_json"))

        let home = try XCTUnwrap(render.tabs.first { $0.id == "home" })
        await session.select(tab: home)
        let routes = try XCTUnwrap(session.variableSnapshot()["user.top_routes_json"])
        XCTAssertTrue(routes.contains("Stage -> Market"))
        XCTAssertEqual(session.variableSnapshot()["user.top_routes_count"], "5")
    }

    func testSessionRendersTheFullToolShowcase() async throws {
        let (session, _, temp) = try makeSession("acme-pos")
        defer { try? FileManager.default.removeItem(at: temp) }
        try await session.provision()

        let render = session.render()
        XCTAssertEqual(render.pageId, "hub")
        XCTAssertGreaterThan(render.declaredVariables.count, 20)
        XCTAssertFalse(WorkspaceBundleTests.customTypes(in: render.document).contains { $0 != nil })
        XCTAssertNotNil(render.document["card"]?["states"]?.arrayValue?.first?["div"]?["items"])

        // The tool catalog is data, so every trigger is a card action the host can dispatch.
        let toolCard = try XCTUnwrap(session.renderer.renderCard(named: "local_db"))
        let urls = Self.actionURLs(in: toolCard.document)
        XCTAssertTrue(urls.contains { $0.hasPrefix("local-db://") })
        XCTAssertFalse(urls.isEmpty)
        let hardwareCard = try XCTUnwrap(session.renderer.renderCard(named: "haptics"))
        XCTAssertTrue(Self.actionURLs(in: hardwareCard.document).contains { $0.hasPrefix("tools://") })
    }

    func testUnlicensedWorkspaceIsReportedNotRendered() throws {
        let bundle = try WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: WorkspaceBundleTests.devServer.appendingPathComponent("owner-pos"))
        )
        var pairs = (bundle.manifest.objectPairs ?? []).filter { $0.0 != "access" }
        pairs.append(("access", .object([
            ("expiresAt", .string("2020-01-01T00:00:00Z"))
        ])))
        let expired = WorkspaceBundle(
            manifest: .object(pairs),
            hub: bundle.hub,
            catalog: bundle.catalog,
            cards: bundle.cards,
            collections: bundle.collections,
            icons: bundle.icons,
            origin: bundle.origin
        )
        let entry = WorkspaceCatalog.entry(for: expired, appKey: "k", deviceId: "d")
        XCTAssertFalse(entry.isLicensed)
        if case .expired = entry.access {} else { XCTFail("expected expired, got \(entry.access)") }
    }

    static func actionURLs(in value: JsonValue) -> [String] {
        var out: [String] = []
        if let pairs = value.objectPairs {
            if let url = value["url"]?.stringOrNull { out.append(url) }
            for pair in pairs { out.append(contentsOf: actionURLs(in: pair.1)) }
        } else if let array = value.arrayValue {
            for item in array { out.append(contentsOf: actionURLs(in: item)) }
        }
        return out
    }
}

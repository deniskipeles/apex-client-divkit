import XCTest
@testable import Engine

/// `search_input` is the only search block the bundles use: it writes its variable on every
/// keystroke and then fires `on_search`. The block is a host control, so this drives the action
/// it fires through the engine — the half both platforms share — and proves a list narrows.
final class WorkspaceSearchTests: XCTestCase {
    private func makeSession(_ slug: String) throws -> (WorkspaceSession, URL) {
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
        return (WorkspaceSession(entry: entry, manager: manager, state: EngineState()), temp)
    }

    private func body(_ document: JsonValue) -> JsonValue {
        document["card"]?["states"]?.arrayValue?.first?["div"] ?? .object([])
    }

    private func searchBlock(_ node: JsonValue) -> JsonValue? {
        if node["custom_type"]?.stringOrNull == "search_input" { return node }
        for child in node["items"]?.arrayValue ?? [] {
            if let hit = searchBlock(child) { return hit }
        }
        for card in node["custom_props"]?["cards"]?.arrayValue ?? [] {
            if let hit = searchBlock(card) { return hit }
        }
        return nil
    }

    /// Runs a block's action list the way the host does: each `@{…}` is resolved against the
    /// variables the previous action left behind, and every call is awaited before the next.
    private func runActions(_ value: JsonValue, session: WorkspaceSession) async {
        let list = value["actions"]?.arrayValue ?? value.arrayValue ?? [value]
        for action in list where action.objectPairs != nil {
            guard let url = action["url"]?.stringOrNull else { continue }
            let variables = session.variableSnapshot()
            let resolved = DivExpression.resolve(url, variables: variables)
            let payload = action["payload"].map { DivExpression.resolvePayload($0, variables: variables) }
            _ = await session.handle(url: resolved, payload: payload)
        }
    }

    func testTheRoutesSearchNarrowsTheListToWhatWasTyped() async throws {
        let (session, temp) = try makeSession("motorbike")
        defer { try? FileManager.default.removeItem(at: temp) }
        try await session.provision()

        let trip = body(session.render(pageId: "trip").document)
        let block = try XCTUnwrap(searchBlock(trip), "the trip page has no search block")
        let props = try XCTUnwrap(block["custom_props"])
        XCTAssertEqual(props["variable"]?.stringOrNull, "user.route_search")
        XCTAssertEqual(props["debounce_ms"]?.intOrNull, 300)

        session.state.pushUpdate(name: "user.route_search", value: .str("Market"))
        let onSearch = try XCTUnwrap(props["on_search"], "the block fires nothing")
        await runActions(onSearch, session: session)

        let rows = try XCTUnwrap(session.variableSnapshot()["user.route_modal_json"])
        XCTAssertTrue(rows.contains("Stage -> Market"), rows)
        XCTAssertFalse(rows.contains("Town -> Airport"), rows)
        XCTAssertEqual(session.variableSnapshot()["user.route_modal_count"], "1")
    }

    func testAStaleSearchQueryDoesNotFilterAFreshList() async throws {
        let (session, temp) = try makeSession("motorbike")
        defer { try? FileManager.default.removeItem(at: temp) }
        try await session.provision()

        let trip = body(session.render(pageId: "trip").document)
        let block = try XCTUnwrap(searchBlock(trip))
        let props = try XCTUnwrap(block["custom_props"])
        let onSearch = try XCTUnwrap(props["on_search"])

        session.state.pushUpdate(name: "user.route_search", value: .str("no-such-route"))
        await runActions(onSearch, session: session)
        XCTAssertEqual(session.variableSnapshot()["user.route_modal_count"], "0")

        session.state.pushUpdate(name: "user.route_search", value: .str(""))
        await runActions(onSearch, session: session)
        XCTAssertEqual(session.variableSnapshot()["user.route_modal_count"], "5")
    }
}

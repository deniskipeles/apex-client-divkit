import XCTest
@testable import Engine

final class WorkspaceBundleTests: XCTestCase {
    static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // EngineTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // apps
            .deletingLastPathComponent() // repo
    }

    static var devServer: URL {
        repoRoot.appendingPathComponent("apps/dev-server/client/public/workspaces")
    }

    func devSource(_ slug: String) -> DirectoryWorkspaceSource {
        DirectoryWorkspaceSource(root: Self.devServer.appendingPathComponent(slug))
    }

    func devBundle(_ slug: String, origin: String = "bundle") throws -> WorkspaceBundle {
        try WorkspaceBundleCodec.fromDirectory(source: devSource(slug), origin: origin)
    }

    func clone(_ bundle: WorkspaceBundle, version: (Int, Int, Int), origin: String = "update") -> WorkspaceBundle {
        var pairs = (bundle.manifest.objectPairs ?? []).filter { $0.0 != "version" }
        pairs.append(("version", WorkspaceVersion(major: version.0, minor: version.1, patch: version.2).json))
        return WorkspaceBundle(
            manifest: .object(pairs),
            hub: bundle.hub,
            catalog: bundle.catalog,
            cards: bundle.cards,
            collections: bundle.collections,
            icons: bundle.icons,
            origin: origin
        )
    }

    // MARK: - Versions

    func testVersionParsingAcceptsStructuredAndLegacyShapes() {
        let structured = JsonValue.object([
            ("version", .object([("major", .int(1)), ("minor", .int(7)), ("patch", .int(2))]))
        ])
        XCTAssertEqual(structured.workspaceVersion, WorkspaceVersion(major: 1, minor: 7, patch: 2))
        XCTAssertEqual(structured.workspaceVersionLabel, "v1.7.2")

        let legacy = JsonValue.object([("schemaVersion", .string("2.3"))])
        XCTAssertEqual(legacy.workspaceVersion, WorkspaceVersion(major: 2, minor: 3, patch: 0))
        XCTAssertEqual(WorkspaceVersion.parseText("v4.1.0"), WorkspaceVersion(major: 4, minor: 1, patch: 0))
        XCTAssertNil(WorkspaceVersion.parseText("not-a-version"))
        XCTAssertEqual(JsonValue.object([]).workspaceVersionLabel, "v1.0.0")
    }

    // MARK: - Bundle decoding

    func testGatewayIndexDecodesOwnerPos() throws {
        let url = Self.devServer.appendingPathComponent("owner-pos/index.json")
        let text = try String(contentsOf: url, encoding: .utf8)
        let bundle = try WorkspaceBundleCodec.decodeAny(text)

        XCTAssertEqual(bundle.id, "owner_pos")
        XCTAssertEqual(bundle.title, "APEX Owner")
        XCTAssertEqual(bundle.cardNames, ["owner_pos", "owner_inventory", "owner_sales"])
        XCTAssertEqual(bundle.collections.count, 3)
        XCTAssertNotNil(bundle.version)
        XCTAssertNotNil(bundle.hubCard?["log_id"]?.stringOrNull)
    }

    func testFolderDecodeMatchesGatewayIndex() throws {
        let folder = try devBundle("owner-pos")
        let indexText = try String(
            contentsOf: Self.devServer.appendingPathComponent("owner-pos/index.json"),
            encoding: .utf8
        )
        let gateway = try WorkspaceBundleCodec.decodeAny(indexText)

        XCTAssertEqual(folder.id, gateway.id)
        XCTAssertEqual(folder.cardNames, gateway.cardNames)
        XCTAssertEqual(folder.collections.count, gateway.collections.count)
        XCTAssertEqual(folder.versionLabel, gateway.versionLabel)
    }

    func testEncryptedGatewayFixtureDecrypts() throws {
        let fixture = Self.repoRoot.appendingPathComponent("apps/android/src/test/resources/workspaces/owner_pos.apxw")
        let blob = try Data(contentsOf: fixture)
        XCTAssertTrue(WorkspaceCipher.isEncrypted(blob))
        let key = try WorkspaceCipher.key(from: "apex-dev-gateway-fixture")
        let text = try WorkspaceCipher.openBundle(blob, key: key)
        let bundle = try WorkspaceBundleCodec.decodeAny(text)

        XCTAssertEqual(bundle.id, "owner_pos")
        XCTAssertEqual(bundle.title, "APEX Owner")
        XCTAssertEqual(bundle.cardNames, ["owner_pos", "owner_inventory", "owner_sales"])
        XCTAssertEqual(bundle.collections.count, 3)
    }

    func testCipherRoundTripAndWrongKeyFails() throws {
        let key = try WorkspaceCipher.key(from: "apex-dev-gateway-fixture")
        let plain = Data("{\"hello\":\"workspace\"}".utf8)
        let sealed = try WorkspaceCipher.encrypt(plain, key: key)
        XCTAssertEqual(Array(sealed.prefix(5)), Array("APXW".utf8) + [1])
        XCTAssertEqual(try WorkspaceCipher.decrypt(sealed, key: key), plain)

        let other = try WorkspaceCipher.key(from: "another-key")
        XCTAssertThrowsError(try WorkspaceCipher.decrypt(sealed, key: other))
    }

    // MARK: - Access policy

    func testAccessPolicyEvaluatesTtlPinnedAndWatermark() {
        let open = JsonValue.object([])
        XCTAssertEqual(WorkspaceAccessPolicy.evaluate(manifest: open, appId: "app_x"), .granted(expiresAt: nil))

        let ttl = JsonValue.object([
            ("access", .object([
                ("issuedAt", .int(1_000_000)),
                ("ttlDays", .int(1))
            ]))
        ])
        XCTAssertEqual(
            WorkspaceAccessPolicy.evaluate(manifest: ttl, appId: nil, now: 1_000_000 + 3_600_000),
            .granted(expiresAt: 1_000_000 + 86_400_000)
        )
        XCTAssertEqual(
            WorkspaceAccessPolicy.evaluate(manifest: ttl, appId: nil, now: 1_000_000 + 86_400_001),
            .expired(expiresAt: 1_000_000 + 86_400_000)
        )
        // A rolled-back clock cannot revive an expired key: the watermark is the floor.
        XCTAssertEqual(
            WorkspaceAccessPolicy.evaluate(
                manifest: ttl,
                appId: nil,
                now: 0,
                watermark: 1_000_000 + 90_000_000
            ),
            .expired(expiresAt: 1_000_000 + 86_400_000)
        )

        let pinned = JsonValue.object([
            ("access", .object([("pinnedAppIds", .array([.string("app_a"), .string("app_b")]))]))
        ])
        XCTAssertEqual(
            WorkspaceAccessPolicy.evaluate(manifest: pinned, appId: "app_b"),
            .granted(expiresAt: nil)
        )
        XCTAssertEqual(
            WorkspaceAccessPolicy.evaluate(manifest: pinned, appId: "app_c"),
            .wrongDevice(expected: ["app_a", "app_b"], actual: "app_c")
        )
        XCTAssertEqual(
            WorkspaceAccessPolicy.evaluate(manifest: pinned, appId: nil),
            .wrongDevice(expected: ["app_a", "app_b"], actual: nil)
        )
    }

    func testAccessPolicyParsesIsoInstants() {
        XCTAssertEqual(WorkspaceAccessPolicy.parseInstant(.string("2026-01-31T00:00:00Z")), 1_769_817_600_000)
        XCTAssertEqual(WorkspaceAccessPolicy.parseInstant(.string("2026-01-31")), 1_769_817_600_000)
        XCTAssertEqual(WorkspaceAccessPolicy.parseInstant(.string("1769817600")), 1_769_817_600_000)
        XCTAssertNil(WorkspaceAccessPolicy.parseInstant(.string("soon")))
    }

    // MARK: - Repository and updates

    func testRepositoryReadsDevFolderAndPrefersAppliedUpdate() throws {
        let owner = try devBundle("owner-pos")
        let updated = clone(owner, version: (9, 9, 9))

        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: temp) }

        let key = try WorkspaceCipher.key(from: "apex-dev-gateway-fixture")
        let container = try WorkspaceCipher.encrypt(Data(WorkspaceBundleCodec.encode(updated).utf8), key: key)
        _ = try WorkspaceUpdate.store(
            container: container,
            key: key,
            filesDir: temp,
            appId: nil,
            source: "test"
        )

        let repository = WorkspaceRepository(
            mode: WorkspaceRepository.MODE_DEV,
            workspaceKey: "apex-dev-gateway-fixture",
            source: devSource("owner-pos"),
            binarySource: MapBinarySource([:]),
            filesDir: temp,
            packagedRoot: ""
        )
        let report = repository.loadAll()
        XCTAssertTrue(report.failures.isEmpty, "\(report.failures)")
        XCTAssertEqual(report.bundles.first?.id, "owner_pos")
        XCTAssertEqual(report.bundles.first?.versionLabel, "v9.9.9")
        XCTAssertTrue(WorkspaceUpdate.installedIds(temp).contains("owner_pos"))
        XCTAssertEqual(WorkspaceUpdate.record("owner_pos", filesDir: temp)?.source, "test")
    }

    func testProdRepositoryRefusesPlaintextAndNeedsAKey() throws {
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: temp) }

        let repository = WorkspaceRepository(
            mode: WorkspaceRepository.MODE_PROD,
            workspaceKey: nil,
            source: MapWorkspaceSource([:]),
            binarySource: MapBinarySource([:]),
            filesDir: temp,
            packagedRoot: ""
        )
        XCTAssertThrowsError(try repository.load("owner_pos"))
    }

    // MARK: - Renderer

    func testRendererProducesPureDivKitForTheToolShowcase() throws {
        let bundle = try devBundle("acme-pos")
        let renderer = DivCardRenderer(bundle: bundle)
        let result = renderer.render()

        XCTAssertEqual(result.pageIds, ["hub"])
        XCTAssertEqual(result.document["card"]?["log_id"]?.stringOrNull, "acme_pos_hub")
        XCTAssertNotNil(result.document["card"]?["states"]?.arrayValue?.first?["div"])
        XCTAssertNil(result.document["card"]?["variables"], "variables are hoisted to the host")
        XCTAssertTrue(result.declaredVariables.keys.contains("user.workspace_title"))
        XCTAssertFalse(Self.customTypes(in: result.document).contains { $0 != nil })
    }

    func testRendererExpandsJsonListRows() throws {
        let bundle = try devBundle("acme-pos")
        let card = try XCTUnwrap(bundle.card(named: "local_db"))
        let hub = JsonValue.object([
            ("card", .object([
                ("log_id", .string("acme_pos_local_db")),
                ("variables", .array(bundle.variables ?? [])),
                ("states", .array([.object([("state_id", .int(0)), ("div", card)])]))
            ]))
        ])
        let wrapped = WorkspaceBundle(
            manifest: bundle.manifest,
            hub: hub,
            catalog: bundle.catalog,
            cards: bundle.cards,
            collections: bundle.collections,
            icons: bundle.icons,
            origin: bundle.origin
        )
        let renderer = DivCardRenderer(bundle: wrapped)
        let rows = """
        [{"id":1,"item_name":"Latte","sku":"SKU-1","price":4.5,"qty":2,"status":"OPEN"},
         {"id":2,"item_name":"Muffin","sku":"SKU-2","price":3.0,"qty":1,"status":"PAID"}]
        """
        let result = renderer.render(variables: ["user.orders_json": rows])

        let json = result.document.serialized
        XCTAssertTrue(json.contains("Latte"))
        XCTAssertTrue(json.contains("Muffin"))
        XCTAssertTrue(json.contains("SKU-2"))
        XCTAssertFalse(json.contains("item.item_name"), "row placeholders must be substituted")
        XCTAssertTrue(result.watchedVariables.contains("user.orders_json"))
    }

    func testRendererExposesNavTabsAndLiftsBottomSheet() throws {
        let bundle = try devBundle("owner-pos")
        let renderer = DivCardRenderer(bundle: bundle)

        XCTAssertEqual(renderer.pageIds, ["owner_pos", "owner_inventory", "owner_sales"])
        XCTAssertEqual(renderer.tabs.map(\.id), ["owner_pos", "owner_inventory", "owner_sales"])
        XCTAssertEqual(renderer.initialPage, "owner_pos")

        let closed = renderer.render(pageId: "owner_sales", variables: ["owner.show_z_sheet": ""])
        XCTAssertEqual(closed.sheets.count, 1)
        XCTAssertFalse(closed.sheets[0].isVisible)

        let open = renderer.render(pageId: "owner_sales", variables: ["owner.show_z_sheet": "open"])
        XCTAssertTrue(open.sheets[0].isVisible)
        XCTAssertEqual(open.sheets[0].id, "z_report_bottom_sheet")
        XCTAssertNotNil(open.sheets[0].document["card"]?["states"]?.arrayValue?.first?["div"])
        XCTAssertTrue(open.watchedVariables.contains("owner.show_z_sheet"))
    }

    func testRendererTurnsButtonsAndChartsIntoStandardNodes() throws {
        let bundle = try devBundle("acme-pos")
        let chartCard = try XCTUnwrap(bundle.card(named: "hourly_chart"))
        let hub = JsonValue.object([
            ("card", .object([
                ("log_id", .string("acme_pos_chart")),
                ("variables", .array(bundle.variables ?? [])),
                ("states", .array([.object([("state_id", .int(0)), ("div", chartCard)])]))
            ]))
        ])
        let wrapped = WorkspaceBundle(
            manifest: bundle.manifest,
            hub: hub,
            catalog: bundle.catalog,
            cards: bundle.cards,
            collections: bundle.collections,
            icons: bundle.icons,
            origin: bundle.origin
        )
        let json = DivCardRenderer(bundle: wrapped).render().document.serialized
        XCTAssertTrue(json.contains("HOURLY POS THROUGHPUT"))
        // The chart is a drawable block, not the old text-bar downgrade: the host owns the
        // drawing, and a chart type it cannot express would have rendered as block characters.
        XCTAssertTrue(json.contains("sdui_chart"))
        XCTAssertFalse(json.contains("▇"))
    }

    func testSimpleExpressionUnderstandsGuards() {
        let variables = ["owner.show_z_sheet": "open", "cust.scan_ok": "false"]
        XCTAssertEqual(
            SimpleExpression.evaluateBoolean("@{owner.show_z_sheet == 'open'}", variables: variables),
            true
        )
        XCTAssertEqual(
            SimpleExpression.evaluateBoolean("@{cust.show_scan_modal == 'open' && !cust.scan_ok}", variables: variables),
            false
        )
        XCTAssertEqual(SimpleExpression.evaluateBoolean("@{!cust.scan_ok}", variables: variables), true)
        XCTAssertEqual(SimpleExpression.evaluateBoolean("@{cust.count > 3}", variables: ["cust.count": "4"]), true)
        XCTAssertNil(SimpleExpression.evaluateBoolean("@{owner.unknown_fn(1)}", variables: variables))
    }

    static func customTypes(in value: JsonValue) -> [String?] {
        var out: [String?] = []
        if let pairs = value.objectPairs {
            if value["type"]?.stringOrNull == "custom" { out.append(value["custom_type"]?.stringOrNull) }
            for pair in pairs { out.append(contentsOf: customTypes(in: pair.1)) }
        } else if let array = value.arrayValue {
            for item in array { out.append(contentsOf: customTypes(in: item)) }
        }
        return out
    }
}

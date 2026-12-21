import XCTest
@testable import Engine

/// A migration copies an existing workspace's records into a new one by collection name, in one
/// transaction, and never runs twice. Mirrors Android's `WorkspaceMigrationTest`.
final class WorkspaceMigrationTests: XCTestCase {

    private var filesDir: URL!
    private var source: WorkspaceDatabase!
    private var target: WorkspaceDatabase!

    override func setUpWithError() throws {
        filesDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-migration-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
        source = WorkspaceDatabase(driver: DirectSqliteDriver(schema: WorkspaceDatabase.Schema()))
        target = WorkspaceDatabase(driver: DirectSqliteDriver(schema: WorkspaceDatabase.Schema()))
    }

    override func tearDownWithError() throws {
        source.driver.close()
        target.driver.close()
        try? FileManager.default.removeItem(at: filesDir)
    }

    private func json(_ text: String) -> JsonValue { JsonValue.parse(text)! }

    private func schema(_ collections: String) throws {
        _ = try ApexKitDatabaseEngine(driver: source.driver).importTenantSchemaJson("{\"collections\":\(collections)}")
    }

    private func rows(_ db: WorkspaceDatabase, _ collection: String) -> [[String: JsonValue]] {
        let engine = ApexKitDatabaseEngine(driver: db.driver)
        guard let col = engine.getCollection(collection) else { return [] }
        return WorkspaceMigration.readRows(db, collectionId: col.id).map { row in
            var data = row.data.asDictionary
            data["id"] = .string(row.id)
            data["created"] = .string(row.created)
            return data
        }
    }

    private let config = WorkspaceMigration.Config(
        from: ["owner_pos"],
        collectionMap: ["stock": "inventory"],
        fieldMap: ["stock": ["sku": "code", "old_col": "new_col"]],
        defaults: ["stock": ["tax_code": .string("VAT16")]]
    )

    private var targetCollections: [JsonValue] {
        [json("""
        {
          "name": "stock",
          "schema": { "fields": {
            "code": { "type": "string", "unique": true },
            "new_col": { "type": "string" },
            "tax_code": { "type": "string", "required": true }
          } },
          "seed": [ { "id": "1", "code": "seed", "tax_code": "VAT16" } ]
        }
        """)]
    }

    // MARK: - Config

    func testTheConfigIsParsedFromTheManifest() throws {
        let raw = json("""
        {
          "from": ["owner_pos", " "],
          "mode": "once_if_empty",
          "replace_seeds": false,
          "copy_files": false,
          "retire_source": "delete",
          "collection_map": { "stock": "inventory" },
          "field_map": { "stock": { "sku": "code" } },
          "defaults": { "stock": { "tax_code": "VAT16" } }
        }
        """)
        let parsed = try XCTUnwrap(WorkspaceMigration.Config.parse(raw))
        XCTAssertEqual(parsed.from, ["owner_pos"])
        XCTAssertEqual(parsed.mode, "once_if_empty")
        XCTAssertFalse(parsed.replaceSeeds)
        XCTAssertFalse(parsed.copyFiles)
        XCTAssertEqual(parsed.retireSource, "delete")
        XCTAssertEqual(parsed.collectionMap, ["stock": "inventory"])
        XCTAssertEqual(parsed.fieldMap, ["stock": ["sku": "code"]])
        XCTAssertEqual(parsed.defaults["stock"]?["tax_code"], .string("VAT16"))

        XCTAssertNil(WorkspaceMigration.Config.parse(nil))
        XCTAssertNil(WorkspaceMigration.Config.parse(json("{}")))
        XCTAssertNil(WorkspaceMigration.Config.parse(json(#"{ "from": [] }"#)))
    }

    func testTheFirstAvailableSourceIsTheFirstOneOnDisk() {
        let raw = json(#"{ "from": ["client_1_pos", "owner_pos"] }"#)
        XCTAssertEqual(
            WorkspaceMigration.firstAvailableSource(raw) { $0 == "owner_pos" },
            "owner_pos"
        )
        XCTAssertNil(WorkspaceMigration.firstAvailableSource(raw) { _ in false })
    }

    // MARK: - Copy

    func testRowsAreCopiedByNameWithFieldRenamesAndDefaults() throws {
        try schema("""
        [
          { "name": "inventory", "schema": { "fields": {
              "sku": { "type": "string", "unique": true },
              "old_col": { "type": "string" },
              "photo": { "type": "string" }
          } } },
          { "name": "routes", "schema": { "fields": { "title": { "type": "string" } } } }
        ]
        """)
        let sourceEngine = ApexKitDatabaseEngine(driver: source.driver)
        _ = try sourceEngine.insertRecord("inventory", data: json("""
        { "id": "42", "sku": "ABC", "old_col": "x",
          "photo": "file:///data/user/0/app/files/workspaces/owner_pos/media/a.jpg" }
        """))
        _ = try sourceEngine.insertRecord("routes", data: json(#"{ "id": "7", "title": "Home" }"#))

        let outcome = try WorkspaceMigration.run(
            target: target,
            targetId: "client_1_pos",
            targetCollections: targetCollections,
            config: config,
            sourceId: "owner_pos",
            source: source,
            filesDir: filesDir
        )

        XCTAssertEqual(outcome.recordCounts, ["stock": 1])
        let copied = try XCTUnwrap(rows(target, "stock").first)
        XCTAssertEqual(copied["id"], .string("42"), "the source's text id is preserved")
        XCTAssertEqual(copied["code"], .string("ABC"), "sku is renamed to code")
        XCTAssertEqual(copied["new_col"], .string("x"))
        XCTAssertNil(copied["sku"])
        XCTAssertEqual(copied["tax_code"], .string("VAT16"), "a missing required field takes the default")
        XCTAssertEqual(
            copied["photo"],
            .string("file:///data/user/0/app/files/workspaces/client_1_pos/media/a.jpg"),
            "the sandbox path is rewritten to the target workspace"
        )
    }

    func testSeedsAreNotCopiedOverTheSourceRowsAndAnEmptyCollectionStillSeeds() throws {
        try schema(#"[ { "name": "inventory", "schema": { "fields": { "sku": { "type": "string" } } } } ]"#)
        _ = try ApexKitDatabaseEngine(driver: source.driver).insertRecord("inventory", data: json(#"{ "id": "1", "sku": "A" }"#))

        let collections = [
            json("""
            { "name": "stock", "schema": { "fields": { "code": { "type": "string" }, "tax_code": { "type": "string", "required": true } } },
              "seed": [ { "id": "1", "code": "seed", "tax_code": "VAT16" } ] }
            """),
            json("""
            { "name": "extras", "schema": { "fields": { "note": { "type": "string" } } },
              "seed": [ { "id": "9", "note": "seeded" } ] }
            """),
        ]

        let outcome = try WorkspaceMigration.run(
            target: target,
            targetId: "client_1_pos",
            targetCollections: collections,
            config: config,
            sourceId: "owner_pos",
            source: source,
            filesDir: filesDir
        )
        XCTAssertEqual(outcome.recordCounts, ["stock": 1, "extras": 0])

        // `stock` keeps the copied row (id 1 from the source, not the seed's row).
        XCTAssertEqual(rows(target, "stock").first?["code"], .string("A"))
        // `extras` had no source rows, so its seed is inserted after the copy.
        XCTAssertEqual(rows(target, "extras").map { $0["note"] }, [.string("seeded")])
    }

    func testTheIdSequenceAdvancesPastTheCopiedNumericIds() throws {
        try schema(#"[ { "name": "inventory", "schema": { "fields": { "sku": { "type": "string" } } } } ]"#)
        let sourceEngine = ApexKitDatabaseEngine(driver: source.driver)
        for id in ["5", "9"] {
            _ = try sourceEngine.insertRecord("inventory", data: json("{ \"id\": \"\(id)\", \"sku\": \"S\(id)\" }"))
        }
        _ = try WorkspaceMigration.run(
            target: target,
            targetId: "client_1_pos",
            targetCollections: [json("""
            { "name": "stock", "schema": { "fields": { "code": { "type": "string" }, "tax_code": { "type": "string" } } } }
            """)],
            config: WorkspaceMigration.Config(from: ["owner_pos"], collectionMap: ["stock": "inventory"]),
            sourceId: "owner_pos",
            source: source,
            filesDir: filesDir
        )

        let generated = try ApexKitDatabaseEngine(driver: target.driver)
            .insertRecord("stock", data: json(#"{ "code": "NEW" }"#))
        XCTAssertEqual(Int(generated).map { $0 > 9 }, true, "a generated id must not collide with 5 or 9")
    }

    func testASecondRunIsSkippedByTheAuditRow() throws {
        try schema(#"[ { "name": "inventory", "schema": { "fields": { "sku": { "type": "string" } } } } ]"#)
        _ = try ApexKitDatabaseEngine(driver: source.driver).insertRecord("inventory", data: json(#"{ "id": "1", "sku": "A" }"#))

        XCTAssertTrue(WorkspaceMigration.shouldRun(
            target: target,
            config: config,
            targetId: "client_1_pos",
            sourceId: "owner_pos"
        ))
        _ = try WorkspaceMigration.run(
            target: target,
            targetId: "client_1_pos",
            targetCollections: targetCollections,
            config: config,
            sourceId: "owner_pos",
            source: source,
            filesDir: filesDir
        )
        XCTAssertFalse(WorkspaceMigration.shouldRun(
            target: target,
            config: config,
            targetId: "client_1_pos",
            sourceId: "owner_pos"
        ), "the audit row is the idempotency guard")
    }

    func testShouldRunIsFalseOnceTheTargetHasRecords() throws {
        try schema(#"[ { "name": "inventory", "schema": { "fields": { "sku": { "type": "string" } } } } ]"#)
        _ = try ApexKitDatabaseEngine(driver: target.driver).importTenantSchemaJson(
            #"{ "collections": [ { "name": "stock", "schema": { "fields": { "code": { "type": "string" } } } } ] }"#
        )
        _ = try ApexKitDatabaseEngine(driver: target.driver)
            .insertRecord("stock", data: json(#"{ "code": "existing" }"#))

        XCTAssertFalse(WorkspaceMigration.shouldRun(
            target: target,
            config: config,
            targetId: "client_1_pos",
            sourceId: "owner_pos"
        ))
    }

    func testAFailedConstraintRollsTheWholeCopyBack() throws {
        try schema(#"[ { "name": "inventory", "schema": { "fields": { "sku": { "type": "string" } } } } ]"#)
        let sourceEngine = ApexKitDatabaseEngine(driver: source.driver)
        _ = try sourceEngine.insertRecord("inventory", data: json(#"{ "id": "1", "sku": "DUP" }"#))
        _ = try sourceEngine.insertRecord("inventory", data: json(#"{ "id": "2", "sku": "DUP" }"#))

        let collections = [json("""
        { "name": "stock", "schema": { "fields": { "code": { "type": "string", "unique": true }, "tax_code": { "type": "string" } } } }
        """)]
        XCTAssertThrowsError(try WorkspaceMigration.run(
            target: target,
            targetId: "client_1_pos",
            targetCollections: collections,
            config: WorkspaceMigration.Config(
                from: ["owner_pos"],
                collectionMap: ["stock": "inventory"],
                fieldMap: ["stock": ["sku": "code"]]
            ),
            sourceId: "owner_pos",
            source: source,
            filesDir: filesDir
        ))
        XCTAssertTrue(rows(target, "stock").isEmpty, "a rejected row must leave the target empty")
        XCTAssertFalse(WorkspaceMigration.hasAuditRow(target, sourceId: "owner_pos", targetId: "client_1_pos"))
    }

    func testTheSandboxAndOfflineCacheAreCopiedWhenConfigured() throws {
        try schema(#"[ { "name": "inventory", "schema": { "fields": { "sku": { "type": "string" } } } } ]"#)
        let media = filesDir.appendingPathComponent("workspaces/owner_pos/media", isDirectory: true)
        try FileManager.default.createDirectory(at: media, withIntermediateDirectories: true)
        try Data("photo".utf8).write(to: media.appendingPathComponent("a.jpg"))
        let cache = filesDir.appendingPathComponent("offline_cache", isDirectory: true)
        try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: cache.appendingPathComponent("owner_pos.json"))

        _ = try WorkspaceMigration.run(
            target: target,
            targetId: "client_1_pos",
            targetCollections: targetCollections,
            config: config,
            sourceId: "owner_pos",
            source: source,
            filesDir: filesDir
        )
        XCTAssertTrue(FileManager.default.fileExists(
            atPath: filesDir.appendingPathComponent("workspaces/client_1_pos/media/a.jpg").path
        ))
        XCTAssertTrue(FileManager.default.fileExists(
            atPath: filesDir.appendingPathComponent("offline_cache/client_1_pos.json").path
        ))
    }
}

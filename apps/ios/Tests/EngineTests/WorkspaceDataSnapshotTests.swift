import XCTest
@testable import Engine

/// A data snapshot is the cross-device half of a migration: the same transform, sealed with the
/// workspace key. Mirrors Android's `WorkspaceDataSnapshotTest`.
final class WorkspaceDataSnapshotTests: XCTestCase {

    private var filesDir: URL!
    private var source: WorkspaceDatabase!
    private var target: WorkspaceDatabase!
    private let key = [UInt8](repeating: 3, count: 32)

    override func setUpWithError() throws {
        filesDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-snapshot-\(UUID().uuidString)", isDirectory: true)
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

    private var targetCollections: [JsonValue] {
        [json("""
        { "name": "stock", "schema": { "fields": {
            "code": { "type": "string", "unique": true },
            "tax_code": { "type": "string" },
            "photo": { "type": "string" }
        } } }
        """)]
    }

    private let config = WorkspaceMigration.Config(
        from: ["owner_pos"],
        collectionMap: ["stock": "inventory"],
        fieldMap: ["stock": ["sku": "code"]],
        defaults: ["stock": ["tax_code": .string("VAT16")]]
    )

    private func seedSource() throws {
        let engine = ApexKitDatabaseEngine(driver: source.driver)
        _ = try engine.importTenantSchemaJson(#"""
        { "collections": [ { "name": "inventory", "schema": { "fields": {
            "sku": { "type": "string" }, "photo": { "type": "string" }
        } } } ] }
        """#)
        _ = try engine.insertRecord("inventory", data: json("""
        { "id": "11", "sku": "ABC",
          "photo": "file:///data/workspaces/owner_pos/media/a.jpg" }
        """))
        let media = filesDir.appendingPathComponent("workspaces/owner_pos/media", isDirectory: true)
        try FileManager.default.createDirectory(at: media, withIntermediateDirectories: true)
        try Data("jpeg".utf8).write(to: media.appendingPathComponent("a.jpg"))
    }

    func testASnapshotRoundTripsRowsAndSandboxFiles() throws {
        try seedSource()
        let blob = try WorkspaceDataSnapshot.export(
            sourceId: "owner_pos",
            db: source,
            filesDir: filesDir,
            key: key
        )
        XCTAssertTrue(WorkspaceCipher.isEncrypted(blob), "a snapshot travels as an APXW blob")

        let outcome = try WorkspaceDataSnapshot.importData(
            blob,
            key: key,
            target: target,
            targetId: "client_1_pos",
            targetCollections: targetCollections,
            config: config,
            filesDir: filesDir
        )
        XCTAssertEqual(outcome.recordCounts, ["stock": 1])

        let engine = ApexKitDatabaseEngine(driver: target.driver)
        let col = try XCTUnwrap(engine.getCollection("stock"))
        let row = try XCTUnwrap(WorkspaceMigration.readRows(target, collectionId: col.id).first)
        XCTAssertEqual(row.id, "11")
        XCTAssertEqual(row.data["code"], .string("ABC"))
        XCTAssertEqual(row.data["tax_code"], .string("VAT16"))
        XCTAssertEqual(
            row.data["photo"],
            .string("file:///data/workspaces/client_1_pos/media/a.jpg")
        )

        let copied = filesDir.appendingPathComponent("workspaces/client_1_pos/media/a.jpg")
        XCTAssertEqual(try String(contentsOf: copied, encoding: .utf8), "jpeg")
    }

    func testASnapshotWithTheWrongFormatIsRefused() throws {
        let payload = json(#"{ "format": "apex.workspace.data/9", "sourceId": "x", "collections": {} }"#)
        let blob = try WorkspaceCipher.encrypt(Data(payload.serialized.utf8), key: key)
        XCTAssertThrowsError(try WorkspaceDataSnapshot.importData(
            blob,
            key: key,
            target: target,
            targetId: "client_1_pos",
            targetCollections: targetCollections,
            config: config,
            filesDir: filesDir
        )) { error in
            XCTAssertEqual(
                (error as? WorkspaceDataSnapshot.SnapshotError)?.message,
                "unsupported data snapshot format: apex.workspace.data/9"
            )
        }
    }

    func testAPathThatEscapesTheSandboxIsNotWritten() throws {
        let payload = json("""
        {
          "format": "apex.workspace.data/1",
          "sourceId": "owner_pos",
          "collections": {},
          "files": {
            "../escape.txt": "aGk=",
            "/absolute.txt": "aGk=",
            "media/ok.txt": "aGk="
          }
        }
        """)
        let blob = try WorkspaceCipher.encrypt(Data(payload.serialized.utf8), key: key)
        _ = try WorkspaceDataSnapshot.importData(
            blob,
            key: key,
            target: target,
            targetId: "client_1_pos",
            targetCollections: [],
            config: WorkspaceMigration.Config(from: ["owner_pos"]),
            filesDir: filesDir
        )
        let sandbox = filesDir.appendingPathComponent("workspaces/client_1_pos")
        XCTAssertFalse(FileManager.default.fileExists(atPath: filesDir.appendingPathComponent("workspaces/escape.txt").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: filesDir.appendingPathComponent("absolute.txt").path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: sandbox.appendingPathComponent("media/ok.txt").path))
    }
}

import XCTest
@testable import Engine

/// `client-1-pos` inherits `owner-pos` records by declaring a `migration` block, so opening it
/// on a device that already has `owner_pos` must show the owner's stock without a rebuild.
final class WorkspaceMigrationProvisionTests: XCTestCase {

    private var root: URL!
    private var filesDir: URL!
    private var manager: WorkspaceManager!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-migrate-provision-\(UUID().uuidString)", isDirectory: true)
        filesDir = root.appendingPathComponent("files", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
        manager = WorkspaceManager(rootDir: root.appendingPathComponent("db", isDirectory: true).path)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private var packagedWorkspaces: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // EngineTests
            .deletingLastPathComponent()   // Tests
            .deletingLastPathComponent()   // apps/ios
            .appendingPathComponent("Workspaces", isDirectory: true)
    }

    /// The bundle tree is generated (`apps/ios/scripts/sync-workspaces.sh`), not committed, so a
    /// checkout without it skips with the command instead of failing on "missing workspace.json".
    private func bundle(_ slug: String) throws -> WorkspaceBundle {
        let folder = packagedWorkspaces.appendingPathComponent(slug, isDirectory: true)
        guard FileManager.default.fileExists(atPath: folder.appendingPathComponent("workspace.json").path) else {
            throw XCTSkip("no generated bundle at \(folder.path); run apps/ios/scripts/sync-workspaces.sh")
        }
        return try WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: packagedWorkspaces.appendingPathComponent(slug, isDirectory: true)),
            origin: "builtin"
        )
    }

    func testOpeningAClientWorkspaceCopiesTheOwnerRecords() async throws {
        // The source workspace already exists on this device with one stock row.
        let owner = WorkspaceDatabase(driver: manager.getDriver("owner_pos"))
        let ownerEngine = ApexKitDatabaseEngine(driver: owner.driver)
        _ = try ownerEngine.importTenantSchemaJson("""
        { "collections": [ { "name": "inventory", "schema": { "fields": {
            "sku": { "type": "string", "unique": true }, "name": { "type": "string" }
        } } } ] }
        """)
        _ = try ownerEngine.insertRecord("inventory", data: JsonValue.parse(#"{ "id": "1", "sku": "OW-1", "name": "Widget" }"#)!)

        let clientBundle = try bundle("client-1-pos")
        XCTAssertNotNil(clientBundle.manifest["migration"], "the shipped bundle declares its migration")

        let session = WorkspaceSession(
            entry: WorkspaceCatalog.entry(for: clientBundle, appKey: "", deviceId: ""),
            manager: manager,
            filesDir: filesDir
        )
        try await session.provision()

        let client = WorkspaceDatabase(driver: manager.getDriver("client_1_pos"))
        let engine = ApexKitDatabaseEngine(driver: client.driver)
        let col = try XCTUnwrap(engine.getCollection("inventory"))
        let rows = WorkspaceMigration.readRows(client, collectionId: col.id)
        XCTAssertEqual(rows.map { $0.data["sku"] }, [.string("OW-1")])
        XCTAssertEqual(rows.first?.data["name"], .string("Widget"))

        // The audit row means a second open only syncs schema/seed.
        try await session.provision()
        let reopened = WorkspaceDatabase(driver: manager.getDriver("client_1_pos"))
        let reopenedCol = try XCTUnwrap(ApexKitDatabaseEngine(driver: reopened.driver).getCollection("inventory"))
        XCTAssertEqual(WorkspaceMigration.readRows(reopened, collectionId: reopenedCol.id).count, 1)
    }

    func testAWorkspaceWithoutMigrationJustImportsItsSchema() async throws {
        let entry = WorkspaceCatalog.entry(for: try bundle("motorbike"), appKey: "", deviceId: "")
        let session = WorkspaceSession(entry: entry, manager: manager, filesDir: filesDir)
        try await session.provision()
        XCTAssertFalse(ApexKitDatabaseEngine(driver: manager.getDriver("motorbike")).listCollections().isEmpty)
    }
}

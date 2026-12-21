import XCTest
@testable import Engine

/// A backup round-trips a workspace, and a hostile or stale archive is refused before it can
/// touch live data. Mirrors Android's `WorkspaceBackupTest`.
final class WorkspaceBackupTests: XCTestCase {

    private var root: URL!
    private var filesDir: URL!
    private var cacheDir: URL!
    private var manager: WorkspaceManager!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-backup-\(UUID().uuidString)", isDirectory: true)
        filesDir = root.appendingPathComponent("files", isDirectory: true)
        cacheDir = root.appendingPathComponent("cache", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: cacheDir, withIntermediateDirectories: true)
        manager = WorkspaceManager(rootDir: root.appendingPathComponent("db", isDirectory: true).path)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func json(_ text: String) -> JsonValue { JsonValue.parse(text)! }

    /// Creates `owner_pos` with one record whose `photo` points at this device's filesDir.
    @discardableResult
    private func seedWorkspace() throws -> WorkspaceDatabase {
        let db = WorkspaceDatabase(driver: manager.getDriver("owner_pos"))
        let engine = ApexKitDatabaseEngine(driver: db.driver)
        _ = try engine.importTenantSchemaJson("""
        { "collections": [ { "name": "inventory", "schema": { "fields": {
            "sku": { "type": "string" }, "photo": { "type": "string" }
        } } } ] }
        """)
        _ = try engine.insertRecord("inventory", data: json("""
        { "id": "1", "sku": "ABC", "photo": "file://\(filesDir.path)/workspaces/owner_pos/media/a.jpg" }
        """))

        let media = filesDir.appendingPathComponent("workspaces/owner_pos/media", isDirectory: true)
        try FileManager.default.createDirectory(at: media, withIntermediateDirectories: true)
        try Data("jpeg".utf8).write(to: media.appendingPathComponent("a.jpg"))

        let cache = filesDir.appendingPathComponent("offline_cache", isDirectory: true)
        try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: cache.appendingPathComponent("owner_pos.json"))
        return db
    }

    private func export(passphrase: String? = nil, plain: Bool = false, key: [UInt8]? = nil) throws -> Data {
        let output = root.appendingPathComponent("out-\(UUID().uuidString).apxbak")
        _ = try WorkspaceBackupManager.export(
            workspaceId: "owner_pos",
            manager: manager,
            filesDir: filesDir,
            cacheDir: cacheDir,
            output: output,
            passphrase: passphrase,
            workspaceKey: key,
            plain: plain
        )
        return try Data(contentsOf: output)
    }

    // MARK: - Round trip

    func testAnArchiveRoundTripsRecordsFilesAndTheOfflineCache() throws {
        try seedWorkspace()
        let archive = try export(passphrase: "correct horse")
        XCTAssertTrue(WorkspaceBackupManager.isEncrypted(archive))

        let info = try WorkspaceBackupManager.inspect(archive: archive, passphrase: "correct horse")
        XCTAssertEqual(info.workspaceId, "owner_pos")
        XCTAssertTrue(info.encrypted)
        XCTAssertEqual(info.fileCount, 3, "db + one media file + offline cache")
        XCTAssertGreaterThan(info.sizeBytes, 0)

        manager.deleteWorkspace("owner_pos")
        try? FileManager.default.removeItem(at: filesDir.appendingPathComponent("workspaces/owner_pos"))

        let result = try WorkspaceBackupManager.restore(
            archive: archive,
            manager: manager,
            filesDir: filesDir,
            cacheDir: cacheDir,
            passphrase: "correct horse"
        )
        XCTAssertEqual(result.workspaceId, "owner_pos")
        XCTAssertEqual(result.recordCount, 1)
        XCTAssertEqual(result.fileCount, 1)

        let db = WorkspaceDatabase(driver: manager.getDriver("owner_pos"))
        let col = try XCTUnwrap(ApexKitDatabaseEngine(driver: db.driver).getCollection("inventory"))
        let row = try XCTUnwrap(WorkspaceMigration.readRows(db, collectionId: col.id).first)
        XCTAssertEqual(row.data["sku"], .string("ABC"))
        XCTAssertEqual(try String(contentsOf: filesDir.appendingPathComponent("workspaces/owner_pos/media/a.jpg"), encoding: .utf8), "jpeg")
        XCTAssertTrue(FileManager.default.fileExists(
            atPath: filesDir.appendingPathComponent("offline_cache/owner_pos.json").path
        ))
    }

    func testAPlainArchiveIsReadableWithoutAPassphrase() throws {
        try seedWorkspace()
        let archive = try export(plain: true)
        XCTAssertFalse(WorkspaceBackupManager.isEncrypted(archive))
        let info = try WorkspaceBackupManager.inspect(archive: archive)
        XCTAssertEqual(info.workspaceId, "owner_pos")
        XCTAssertFalse(info.encrypted)
    }

    func testAWorkspaceKeySealedArchiveNeedsNoPassphraseToRestore() throws {
        try seedWorkspace()
        let key = [UInt8](repeating: 4, count: 32)
        let archive = try export(key: key)
        let info = try WorkspaceBackupManager.inspect(archive: archive, workspaceKey: key)
        XCTAssertEqual(info.workspaceId, "owner_pos")
    }

    // MARK: - Rejections

    func testAWrongPassphraseIsRefused() throws {
        try seedWorkspace()
        let archive = try export(passphrase: "right")
        XCTAssertThrowsError(try WorkspaceBackupManager.inspect(archive: archive, passphrase: "wrong")) { error in
            XCTAssertEqual((error as? WorkspaceBackupManager.BackupError)?.message, "Wrong passphrase or workspace key")
        }
    }

    func testAChecksumTamperIsRefused() throws {
        try seedWorkspace()
        let archive = try export(plain: true)
        var entries = try WorkspaceZip.entries(archive)
        guard let index = entries.firstIndex(where: { $0.name == "files/media/a.jpg" }) else {
            return XCTFail("the sandbox file must be in the archive")
        }
        entries[index] = WorkspaceZip.Entry(name: "files/media/a.jpg", bytes: Data("tampered".utf8))
        let tampered = try WorkspaceZip.write(entries)

        XCTAssertThrowsError(try WorkspaceBackupManager.inspect(archive: tampered)) { error in
            XCTAssertEqual(
                (error as? WorkspaceBackupManager.BackupError)?.message,
                "Checksum mismatch for files/media/a.jpg"
            )
        }
    }

    func testANewerSchemaIsRefused() throws {
        try seedWorkspace()
        let archive = try export(plain: true)
        var entries = try WorkspaceZip.entries(archive)
        guard let dbIndex = entries.firstIndex(where: { $0.name == WorkspaceBackupManager.databaseEntry }),
              let manifestIndex = entries.firstIndex(where: { $0.name == "backup.json" }) else {
            return XCTFail("the archive must carry the database and manifest")
        }

        // Bump the snapshot's user_version and re-checksum it, so only the schema check can fail.
        let dbFile = root.appendingPathComponent("bumped.db")
        try entries[dbIndex].bytes.write(to: dbFile)
        let driver = DirectSqliteDriver(schema: WorkspaceDatabase.Schema(), path: dbFile.path)
        driver.executeUpdate(
            identifier: nil,
            sql: "PRAGMA user_version = \(WorkspaceDatabase.Schema.versionValue + 1)",
            parameters: 0,
            binders: nil
        )
        driver.close()
        let bumped = try Data(contentsOf: dbFile)
        entries[dbIndex] = WorkspaceZip.Entry(name: WorkspaceBackupManager.databaseEntry, bytes: bumped)

        var manifest = try XCTUnwrap(JsonValue.parse(String(decoding: entries[manifestIndex].bytes, as: UTF8.self)))
        var pairs = manifest.objectPairs ?? []
        pairs = pairs.map { key, value in
            guard key == "sha256s", var hashes = value.objectPairs else { return (key, value) }
            hashes = hashes.map { $0.0 == WorkspaceBackupManager.databaseEntry
                ? ($0.0, .string(WorkspaceCipher.sha256Hex(bumped)))
                : $0
            }
            return (key, .object(hashes))
        }
        manifest = .object(pairs)
        entries[manifestIndex] = WorkspaceZip.Entry(name: "backup.json", bytes: Data(manifest.serialized.utf8))

        let tampered = try WorkspaceZip.write(entries)
        XCTAssertThrowsError(try WorkspaceBackupManager.restore(
            archive: tampered,
            manager: manager,
            filesDir: filesDir,
            cacheDir: cacheDir,
            overwrite: true
        )) { error in
            XCTAssertEqual(
                (error as? WorkspaceBackupManager.BackupError)?.message,
                "Backup was created by a newer version of ApexClient"
            )
        }
    }

    func testAZipSlipEntryIsRefused() throws {
        let archive = try WorkspaceZip.write([
            WorkspaceZip.Entry(name: "backup.json", bytes: Data("{}".utf8)),
            WorkspaceZip.Entry(name: "../escape.txt", bytes: Data("hi".utf8)),
        ])
        XCTAssertThrowsError(try WorkspaceBackupManager.unpack(archive)) { error in
            XCTAssertEqual(
                (error as? WorkspaceBackupManager.BackupError)?.message,
                "Blocked unsafe zip entry: ../escape.txt"
            )
        }
    }

    func testAnExistingWorkspaceNeedsOverwrite() throws {
        try seedWorkspace()
        let archive = try export(passphrase: "p")
        XCTAssertThrowsError(try WorkspaceBackupManager.restore(
            archive: archive,
            manager: manager,
            filesDir: filesDir,
            cacheDir: cacheDir,
            passphrase: "p"
        )) { error in
            XCTAssertEqual(
                (error as? WorkspaceBackupManager.BackupError)?.message,
                "Workspace 'owner_pos' already exists; confirm overwrite"
            )
        }
    }

    // MARK: - Path rewriting

    func testRestoredRecordPathsPointAtThisDevicesFilesDir() throws {
        try seedWorkspace()
        let archive = try export(passphrase: "p")

        // Restore into a second device profile: a different filesDir and database root.
        let otherFiles = root.appendingPathComponent("other/files", isDirectory: true)
        try FileManager.default.createDirectory(at: otherFiles, withIntermediateDirectories: true)
        let otherManager = WorkspaceManager(rootDir: root.appendingPathComponent("other/db", isDirectory: true).path)

        _ = try WorkspaceBackupManager.restore(
            archive: archive,
            manager: otherManager,
            filesDir: otherFiles,
            cacheDir: cacheDir,
            passphrase: "p"
        )
        let db = WorkspaceDatabase(driver: otherManager.getDriver("owner_pos"))
        let col = try XCTUnwrap(ApexKitDatabaseEngine(driver: db.driver).getCollection("inventory"))
        let row = try XCTUnwrap(WorkspaceMigration.readRows(db, collectionId: col.id).first)
        XCTAssertEqual(
            row.data["photo"],
            .string("file://\(otherFiles.path)/workspaces/owner_pos/media/a.jpg")
        )
        XCTAssertTrue(FileManager.default.fileExists(
            atPath: otherFiles.appendingPathComponent("workspaces/owner_pos/media/a.jpg").path
        ))
    }
}

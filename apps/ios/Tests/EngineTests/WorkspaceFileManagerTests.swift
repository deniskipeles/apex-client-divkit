import XCTest
@testable import Engine

/// The file manager's job is attribution: every byte of a workspace is either media or SQLite,
/// and a tenant database whose sandbox is gone still shows up. Mirrors Android's
/// `WorkspaceFileManagerTest`.
final class WorkspaceFileManagerTests: XCTestCase {

    private var root: URL!
    private var manager: WorkspaceFileManager!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-files-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        manager = WorkspaceFileManager(rootDir: root.path)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func write(_ path: String, bytes: Int) throws {
        let url = root.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 0, count: bytes).write(to: url)
    }

    func testTheMediaAndDatabaseFootprintsAreReportedSeparately() throws {
        try write("workspaces/owner_pos/media/photo.jpg", bytes: 900)
        try write("databases/workspace_owner_pos.db", bytes: 100)
        try write("databases/workspace_owner_pos.db-wal", bytes: 20)
        try write("databases/workspace_owner_pos.db-shm", bytes: 5)

        let folders = manager.listWorkspaceFolders(knownWorkspaceIds: ["owner_pos"])
        XCTAssertEqual(folders.count, 1)
        let folder = try XCTUnwrap(folders.first)
        XCTAssertEqual(folder.sandboxBytes, 900)
        XCTAssertEqual(folder.databaseBytes, 125)
        XCTAssertEqual(folder.sizeBytes, 1025)
        XCTAssertEqual(folder.displayName, "owner_pos")
        XCTAssertEqual(folder.fileCount, 4)
        XCTAssertEqual(folder.databasePath, manager.databaseFile("owner_pos"))
    }

    func testADatabaseWithoutASandboxIsStillListed() throws {
        try write("databases/workspace_orphan.db", bytes: 64)
        let folders = manager.listWorkspaceFolders(knownWorkspaceIds: [])
        let folder = try XCTUnwrap(folders.first)
        XCTAssertEqual(folder.workspaceId, "orphan")
        XCTAssertEqual(folder.displayName, "orphan (database only)")
        XCTAssertEqual(folder.sandboxBytes, 0)
        XCTAssertEqual(folder.databaseBytes, 64)
    }

    func testAProvisionedWorkspaceWithNothingOnDiskIsHidden() {
        XCTAssertTrue(manager.listWorkspaceFolders(knownWorkspaceIds: ["never_opened"]).isEmpty)
    }

    func testTheWorkspaceRootAppendsTheDatabaseAsAReadOnlyEntry() throws {
        try write("workspaces/owner_pos/notes.txt", bytes: 3)
        try write("databases/workspace_owner_pos.db", bytes: 8)

        let folder = try XCTUnwrap(manager.listWorkspaceFolders(knownWorkspaceIds: ["owner_pos"]).first)
        let entries = manager.listForBrowse(folder, dir: folder.dirPath)
        XCTAssertEqual(entries.map(\.name), ["notes.txt", "workspace_owner_pos.db"])
        XCTAssertEqual(entries.last?.isReadOnly, true)
        XCTAssertEqual(entries.first?.isReadOnly, false)
    }

    func testASubdirectoryIsAPlainListing() throws {
        try write("workspaces/owner_pos/media/a.jpg", bytes: 4)
        let folder = try XCTUnwrap(manager.listWorkspaceFolders(knownWorkspaceIds: ["owner_pos"]).first)
        let entries = manager.listForBrowse(folder, dir: folder.dirPath + "/media")
        XCTAssertEqual(entries.map(\.name), ["a.jpg"])
        XCTAssertEqual(entries.first?.isReadOnly, false)
    }

    func testFoldersSortByIdentifier() throws {
        try write("workspaces/zulu/a.txt", bytes: 1)
        try write("workspaces/Alpha/a.txt", bytes: 1)
        let ids = manager.listWorkspaceFolders(knownWorkspaceIds: []).map(\.workspaceId)
        XCTAssertEqual(ids, ["Alpha", "zulu"])
    }

    /// macOS puts `NSTemporaryDirectory()` under `/var`, a symlink to `/private/var`, and
    /// `FileManager.enumerator` resolves it while the folder it was given keeps the link. A raw
    /// `path.hasPrefix` comparison then fails and every entry collapses to its file name, which
    /// is how a backup archived `files/a.jpg` instead of `files/media/a.jpg`.
    func testAnEntryUnderASymlinkedRootKeepsItsSubdirectory() throws {
        let real = root.appendingPathComponent("real/media", isDirectory: true)
        try FileManager.default.createDirectory(at: real, withIntermediateDirectories: true)
        try Data("jpeg".utf8).write(to: real.appendingPathComponent("a.jpg"))
        let link = root.appendingPathComponent("link", isDirectory: true)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: root.appendingPathComponent("real"))

        let entry = real.appendingPathComponent("a.jpg")
        XCTAssertEqual(entry.relativePath(from: link), "media/a.jpg")
        XCTAssertEqual(entry.relativePath(from: real), "a.jpg")
        XCTAssertNil(entry.relativePath(from: root.appendingPathComponent("elsewhere")))
    }
}

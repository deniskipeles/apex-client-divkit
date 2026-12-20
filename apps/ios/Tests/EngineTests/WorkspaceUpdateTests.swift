import XCTest
@testable import Engine

/// A dev channel update is the gateway's plaintext `index.json`, not a folder of files and not a
/// sealed container. `WorkspaceUpdate` has to find, list and decode it all the same.
final class WorkspaceUpdateTests: XCTestCase {

    private var filesDir: URL!

    override func setUpWithError() throws {
        filesDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-update-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: filesDir)
    }

    private func writeIndex(_ id: String, title: String) throws -> URL {
        let dir = WorkspaceUpdate.folder(id, filesDir: filesDir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let document = """
        {
          "manifest": { "id": "\(id)", "title": "\(title)", "version": { "major": 1, "minor": 2, "patch": 3 } },
          "hub": { "card": { "type": "container", "items": [] } },
          "cards": {},
          "order": [],
          "collections": {}
        }
        """
        let file = dir.appendingPathComponent(WorkspaceUpdate.INDEX)
        try document.write(to: file, atomically: true, encoding: .utf8)
        return dir
    }

    func testAPlaintextIndexJsonIsListedAndDecoded() throws {
        _ = try writeIndex("demo_ws", title: "Demo Workspace")

        XCTAssertEqual(WorkspaceUpdate.installedIds(filesDir), ["demo_ws"])

        let bundle = WorkspaceUpdate.updatedBundle(
            "demo_ws",
            filesDir: filesDir,
            mode: WorkspaceRepository.MODE_DEV,
            workspaceKey: nil
        )
        XCTAssertEqual(bundle?.id, "demo_ws")
        XCTAssertEqual(bundle?.title, "Demo Workspace")
        XCTAssertEqual(bundle?.origin, "gateway")
    }

    func testTheProdChannelNeverReadsAPlaintextUpdate() throws {
        _ = try writeIndex("demo_ws", title: "Demo Workspace")
        XCTAssertNil(
            WorkspaceUpdate.updatedBundle(
                "demo_ws",
                filesDir: filesDir,
                mode: WorkspaceRepository.MODE_PROD,
                workspaceKey: nil
            )
        )
    }

    func testAnUnreadableFolderIsIgnoredRatherThanCrashing() throws {
        let dir = WorkspaceUpdate.folder("broken_ws", filesDir: filesDir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try "not json".write(
            to: dir.appendingPathComponent(WorkspaceUpdate.INDEX),
            atomically: true,
            encoding: .utf8
        )
        XCTAssertNil(
            WorkspaceUpdate.updatedBundle(
                "broken_ws",
                filesDir: filesDir,
                mode: WorkspaceRepository.MODE_DEV,
                workspaceKey: nil
            )
        )
    }
}

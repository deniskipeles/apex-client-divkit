import XCTest
@testable import Engine

/// Peer sharing moves the exact `APXW` bytes the gateway published, and the receiver's licence
/// check is the only thing that can accept them. Mirrors Android's `WorkspaceSharePackagerTest`.
final class WorkspaceSharePackagerTests: XCTestCase {

    private var filesDir: URL!
    private let key = [UInt8](repeating: 7, count: 32)

    override func setUpWithError() throws {
        filesDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-share-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: filesDir)
    }

    private func bundleDocument(
        id: String = "owner_pos",
        access: String? = nil
    ) -> String {
        let accessBlock = access.map { ", \"access\": \($0)" } ?? ""
        return """
        {
          "format": "apex.workspace.bundle/1",
          "manifest": { "id": "\(id)", "title": "Owner POS", "version": { "major": 1, "minor": 2, "patch": 3 }\(accessBlock) },
          "hub": { "type": "container", "items": [] },
          "cards": [],
          "collections": []
        }
        """
    }

    private func sealed(_ text: String) throws -> Data {
        try WorkspaceCipher.encrypt(Data(text.utf8), key: key)
    }

    private func storeUpdate(_ text: String, id: String = "owner_pos") throws -> Data {
        let blob = try sealed(text)
        let dir = WorkspaceUpdate.folder(id, filesDir: filesDir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try blob.write(to: dir.appendingPathComponent(WorkspaceUpdate.BIN))
        return blob
    }

    // MARK: - Send

    func testTheSignedBinIsServedVerbatim() throws {
        let blob = try storeUpdate(bundleDocument())
        let package = try WorkspaceSharePackager.loadShareableBin(id: "owner_pos", filesDir: filesDir, key: key)

        XCTAssertEqual(package.bytes, blob, "the bytes must not be re-encoded")
        XCTAssertEqual(package.title, "Owner POS")
        XCTAssertEqual(package.versionLabel, "v1.2.3")
        XCTAssertEqual(package.sha256, WorkspaceCipher.sha256Hex(blob))
        XCTAssertFalse(package.restricted)
    }

    func testAPackagedBinIsUsedWhenNoUpdateIsApplied() throws {
        let packaged = filesDir.appendingPathComponent("packaged.bin")
        let blob = try sealed(bundleDocument())
        try blob.write(to: packaged)

        let package = try WorkspaceSharePackager.loadShareableBin(
            id: "owner_pos",
            filesDir: filesDir,
            key: key,
            packagedBin: packaged
        )
        XCTAssertEqual(package.bytes, blob)
    }

    func testAPlaintextWorkspaceCannotBeShared() throws {
        let dir = WorkspaceRepository.importRoot(filesDir).appendingPathComponent("owner_pos")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try bundleDocument().write(to: dir.appendingPathComponent("workspace.json"), atomically: true, encoding: .utf8)

        XCTAssertThrowsError(try WorkspaceSharePackager.loadShareableBin(id: "owner_pos", filesDir: filesDir, key: key)) { error in
            XCTAssertEqual(
                (error as? WorkspaceSharePackager.ShareError)?.message,
                "No signed workspace.bin on device. Update from the gateway first to share this workspace."
            )
        }
    }

    func testABuildWithoutAKeyRefusesToInspectTheBin() throws {
        _ = try storeUpdate(bundleDocument())
        XCTAssertThrowsError(try WorkspaceSharePackager.loadShareableBin(id: "owner_pos", filesDir: filesDir, key: nil))
    }

    func testAWorkspaceCanOptOutOfPeerSharing() throws {
        _ = try storeUpdate(bundleDocument(access: #"{ "allowPeerShare": false }"#))
        XCTAssertThrowsError(try WorkspaceSharePackager.loadShareableBin(id: "owner_pos", filesDir: filesDir, key: key)) { error in
            XCTAssertEqual((error as? WorkspaceSharePackager.ShareError)?.message, "This workspace does not permit peer sharing")
        }
    }

    func testAPinOrExpiryMarksThePackageRestricted() throws {
        _ = try storeUpdate(bundleDocument(access: #"{ "pinnedAppIds": ["app_x"] }"#))
        XCTAssertTrue(try WorkspaceSharePackager.loadShareableBin(id: "owner_pos", filesDir: filesDir, key: key).restricted)
    }

    // MARK: - Receive

    func testAValidContainerIsAccepted() throws {
        let blob = try sealed(bundleDocument())
        guard case let .accepted(bundle, bytes, encrypted, _) = WorkspaceSharePackager.verify(
            bytes: blob,
            key: key,
            appId: nil
        ) else {
            return XCTFail("a valid container must be accepted")
        }
        XCTAssertEqual(bundle.id, "owner_pos")
        XCTAssertEqual(bytes, blob)
        XCTAssertTrue(encrypted)
    }

    func testEveryRejectionCarriesACodeAndAStatus() {
        func bounce(_ verdict: WorkspaceSharePackager.Verdict) -> (String, Int)? {
            guard case let .bounced(_, code, status) = verdict else { return nil }
            return (code, status)
        }

        XCTAssertEqual(bounce(WorkspaceSharePackager.verify(bytes: Data(), key: key, appId: nil))?.0, "EMPTY")
        XCTAssertEqual(bounce(WorkspaceSharePackager.verify(bytes: Data("plain".utf8), key: key, appId: nil))?.0, "NOT_APXW")
        let wrongKey = [UInt8](repeating: 9, count: 32)
        let blob = try! sealed(bundleDocument())
        XCTAssertEqual(bounce(WorkspaceSharePackager.verify(bytes: blob, key: nil, appId: nil))?.0, "NO_KEY")
        XCTAssertEqual(bounce(WorkspaceSharePackager.verify(bytes: blob, key: wrongKey, appId: nil))?.0, "WRONG_KEY")
    }

    func testAPinToAnotherDeviceIsBounced() throws {
        let blob = try sealed(bundleDocument(access: #"{ "pinnedAppIds": ["app_other"] }"#))
        guard case let .bounced(reason, code, status) = WorkspaceSharePackager.verify(
            bytes: blob,
            key: key,
            appId: "app_mine"
        ) else {
            return XCTFail("a pinned workspace must bounce for another device")
        }
        XCTAssertEqual(code, "WRONG_DEVICE")
        XCTAssertEqual(status, 403)
        XCTAssertTrue(reason.contains("app_mine"), reason)
    }

    func testAnExpiredLicenceIsBouncedWith410() throws {
        let blob = try sealed(bundleDocument(access: #"{ "issuedAt": 1000, "ttlDays": 1 }"#))
        guard case let .bounced(_, code, status) = WorkspaceSharePackager.verify(
            bytes: blob,
            key: key,
            appId: nil,
            now: 1000 + 2 * 86_400_000
        ) else {
            return XCTFail("an expired workspace must bounce")
        }
        XCTAssertEqual(code, "EXPIRED")
        XCTAssertEqual(status, 410)
    }

    func testAnAcceptedPackageIsInstalledAndABounceWritesNothing() throws {
        let blob = try sealed(bundleDocument())
        let verdict = WorkspaceSharePackager.verify(bytes: blob, key: key, appId: nil)
        _ = try WorkspaceSharePackager.install(verdict, key: key, filesDir: filesDir, appId: nil)
        XCTAssertEqual(
            try Data(contentsOf: WorkspaceUpdate.folder("owner_pos", filesDir: filesDir).appendingPathComponent(WorkspaceUpdate.BIN)),
            blob
        )

        let other = try sealed(bundleDocument(id: "other_ws"))
        let bounced = WorkspaceSharePackager.verify(bytes: other, key: [UInt8](repeating: 1, count: 32), appId: nil)
        XCTAssertThrowsError(try WorkspaceSharePackager.install(bounced, key: key, filesDir: filesDir, appId: nil))
        XCTAssertFalse(FileManager.default.fileExists(
            atPath: WorkspaceUpdate.folder("other_ws", filesDir: filesDir).appendingPathComponent(WorkspaceUpdate.BIN).path
        ), "a bounce must not touch workspace_updates")
    }
}

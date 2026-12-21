import XCTest
@testable import Engine

/// The Files tab reports iOS's two numbers — App and Data — from disjoint buckets. Mirrors
/// Android's `AppStorageReportTest`.
final class AppStorageReportTests: XCTestCase {

    private var root: URL!
    private var packageFile: URL!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-storage-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        packageFile = FileManager.default.temporaryDirectory
            .appendingPathComponent("ApexClient-\(UUID().uuidString).app")
        try Data(repeating: 1, count: 5000).write(to: packageFile)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
        try? FileManager.default.removeItem(at: packageFile)
    }

    private func write(_ path: String, bytes: Int) throws {
        let url = root.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(repeating: 0, count: bytes).write(to: url)
    }

    func testBucketsAreDisjointAndAddUpToTheTotal() throws {
        try write("workspaces/owner_pos/media/a.jpg", bytes: 1000)
        try write("databases/workspace_owner_pos.db", bytes: 400)
        try write("databases/workspace_owner_pos.db-wal", bytes: 100)
        try write("databases/settings.db", bytes: 50)
        try write("offline_cache/queue.json", bytes: 30)
        try write("export.csv", bytes: 20)
        try write("attachments/blob.bin", bytes: 7)
        try write("cache/image_source/x.jpg", bytes: 11)

        let report = AppStorageReportBuilder.build(dataDir: root, packageFiles: [packageFile])

        XCTAssertEqual(report.packageBytes, 5000)
        XCTAssertEqual(report.workspaceBytes, 1000)
        XCTAssertEqual(report.tenantDatabaseBytes, 500)
        XCTAssertEqual(report.otherDatabaseBytes, 50)
        XCTAssertEqual(report.offlineCacheBytes, 30)
        XCTAssertEqual(report.otherFileBytes, 20)
        XCTAssertEqual(report.cacheBytes, 11)
        XCTAssertEqual(report.otherDataBytes, 7)
        XCTAssertEqual(report.dataBytes, 1618)
        XCTAssertEqual(report.totalBytes, 6618)
    }

    func testAMissingDirectoryContributesZeroRatherThanFailing() {
        let report = AppStorageReportBuilder.build(dataDir: root, packageFiles: [])
        XCTAssertEqual(report.totalBytes, 0)
        XCTAssertEqual(report.dataBytes, 0)
        XCTAssertTrue(report.breakdown.isEmpty)
    }

    func testAMissingPackageFileIsNotCounted() {
        let report = AppStorageReportBuilder.build(
            dataDir: root,
            packageFiles: [packageFile, root.appendingPathComponent("does-not-exist")]
        )
        XCTAssertEqual(report.packageBytes, 5000)
    }

    func testBreakdownIsLargestFirstAndSkipsEmptyBuckets() throws {
        try write("workspaces/a/one.bin", bytes: 300)
        try write("databases/workspace_a.db", bytes: 100)
        let report = AppStorageReportBuilder.build(dataDir: root, packageFiles: [])
        XCTAssertEqual(report.breakdown.map(\.label), ["Workspaces", "Workspace databases"])
        XCTAssertEqual(report.breakdown.map(\.bytes), [300, 100])
    }
}

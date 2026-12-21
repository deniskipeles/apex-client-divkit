import XCTest
@testable import Engine

/// `TempImageStore` is what keeps the vision tools' source images from filling the cache.
/// Mirrors Android's `TempImageStoreTest`.
final class TempImageStoreTests: XCTestCase {

    private var dir: URL!

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-temp-images-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func names() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).sorted()
    }

    func testStoringKeepsAtMostTheNewestFour() {
        var stored: [URL] = []
        for index in 0..<6 {
            guard let url = TempImageStore.store(dir: dir, bytes: Data(repeating: UInt8(index), count: 10), prefix: "capture") else {
                return XCTFail("store \(index) failed")
            }
            stored.append(url)
            // Distinguish mtimes: prune orders by modification date, newest first.
            try? FileManager.default.setAttributes(
                [.modificationDate: Date(timeIntervalSince1970: Double(1_000 + index))],
                ofItemAtPath: url.path
            )
        }
        XCTAssertEqual(names().count, 4)
        let survivors = Set(names())
        for url in stored.prefix(2) { XCTAssertFalse(survivors.contains(url.lastPathComponent)) }
    }

    func testPruneReportsTheBytesItFreed() throws {
        for index in 0..<3 {
            let url = dir.appendingPathComponent("img\(index).jpg")
            try Data(repeating: 0, count: 100).write(to: url)
            try FileManager.default.setAttributes(
                [.modificationDate: Date(timeIntervalSince1970: Double(1_000 + index))],
                ofItemAtPath: url.path
            )
        }
        let freed = TempImageStore.prune(dir: dir, keep: 1)
        XCTAssertEqual(freed, 200)
        XCTAssertEqual(names(), ["img2.jpg"])
    }

    func testPruneOfASmallerDirectoryIsANoOp() throws {
        try Data(repeating: 0, count: 5).write(to: dir.appendingPathComponent("a.jpg"))
        XCTAssertEqual(TempImageStore.prune(dir: dir, keep: 4), 0)
        XCTAssertEqual(names(), ["a.jpg"])
    }

    func testClearRemovesFilesAndSubdirectories() throws {
        try Data(repeating: 0, count: 10).write(to: dir.appendingPathComponent("a.jpg"))
        let nested = dir.appendingPathComponent("nested", isDirectory: true)
        try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: true)
        try Data(repeating: 0, count: 20).write(to: nested.appendingPathComponent("b.jpg"))

        XCTAssertEqual(TempImageStore.clear(dir: dir), 30)
        XCTAssertTrue(names().isEmpty)
    }

    func testLegacyFilesAtTheCacheRootArePruned() throws {
        let cache = dir.appendingPathComponent("cache", isDirectory: true)
        try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
        for name in ["picked_1.jpg", "captured_2.jpg", "keep.jpg", "picked_3.png"] {
            try Data(repeating: 0, count: 4).write(to: cache.appendingPathComponent(name))
        }
        XCTAssertEqual(TempImageStore.pruneLegacy(cacheDir: cache), 8)
        XCTAssertEqual(
            ((try? FileManager.default.contentsOfDirectory(atPath: cache.path)) ?? []).sorted(),
            ["keep.jpg", "picked_3.png"]
        )
    }
}

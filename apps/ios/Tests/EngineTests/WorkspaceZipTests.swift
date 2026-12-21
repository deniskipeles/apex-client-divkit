import XCTest
@testable import Engine

/// `WorkspaceZip` reads what a desktop writes and writes what `unzip` reads.
final class WorkspaceZipTests: XCTestCase {

    /// Produced by Python's `zipfile` with `ZIP_DEFLATED`, so this is a third-party archive,
    /// not our own writer round-tripping itself.
    private var fixture: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("Fixtures/workspace-folder.zip")
    }

    func testADesktopZipIsReadThroughItsCentralDirectory() throws {
        let bytes = try Data(contentsOf: fixture)
        XCTAssertTrue(WorkspaceZip.isZip(bytes))

        let entries = try WorkspaceZip.entries(bytes)
        XCTAssertEqual(entries.map(\.name).sorted(), [
            "owner_pos/card.json",
            "owner_pos/collections/index.json",
            "owner_pos/collections/routes.json",
            "owner_pos/tools/home.json",
            "owner_pos/workspace.json",
        ])
        let manifest = try XCTUnwrap(entries.first { $0.name.hasSuffix("workspace.json") })
        let text = String(decoding: manifest.bytes, as: UTF8.self)
        XCTAssertTrue(text.contains("\"id\": \"zip_ws\""), text)
        XCTAssertTrue(WorkspaceZip.names(bytes).contains("owner_pos/card.json"))
    }

    func testAWrittenArchiveRoundTripsBothMethods() throws {
        let payload = String(repeating: "{\"a\":1},", count: 500)
        let entries = [
            WorkspaceZip.Entry(name: "a.json", bytes: Data(payload.utf8)),
            WorkspaceZip.Entry(name: "empty.json", bytes: Data()),
            WorkspaceZip.Entry(name: "dir/b.txt", bytes: Data("hello".utf8)),
        ]

        for deflate in [true, false] {
            let archive = try WorkspaceZip.write(entries, deflate: deflate)
            XCTAssertTrue(WorkspaceZip.isZip(archive))
            let read = try WorkspaceZip.entries(archive)
            XCTAssertEqual(read.map(\.name), ["a.json", "empty.json", "dir/b.txt"])
            XCTAssertEqual(String(decoding: read[0].bytes, as: UTF8.self), payload)
            XCTAssertEqual(read[1].bytes.count, 0)
            XCTAssertEqual(String(decoding: read[2].bytes, as: UTF8.self), "hello")
        }

        // Deflate is only kept when it actually shrinks the entry.
        let compressed = try WorkspaceZip.write(entries, deflate: true)
        let stored = try WorkspaceZip.write(entries, deflate: false)
        XCTAssertLessThan(compressed.count, stored.count)
    }

    func testSomethingThatIsNotAZipIsRejected() {
        XCTAssertFalse(WorkspaceZip.isZip(Data("PK".utf8)))
        XCTAssertFalse(WorkspaceZip.isZip(Data("{\"a\":1}".utf8)))
        XCTAssertThrowsError(try WorkspaceZip.entries(Data("not a zip at all".utf8)))
    }

    func testCrcIsTheStandardOne() {
        // CRC-32 of "123456789" is 0xCBF43926.
        XCTAssertEqual(WorkspaceZip.crc32(Array("123456789".utf8)), 0xCBF4_3926)
    }
}

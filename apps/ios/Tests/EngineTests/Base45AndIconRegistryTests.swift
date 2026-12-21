import XCTest
@testable import Engine

/// Base45 (RFC 9285) and the custom icon pack registry. Mirrors Android's `Base45Test` and
/// `CustomIconRegistryTest`.
final class Base45AndIconRegistryTests: XCTestCase {

    // MARK: - Base45

    func testTheRfcVectorRoundTrips() throws {
        // RFC 9285 §4: "AB" -> "BB8", "Hello!!" -> "%69 VD92EX0".
        XCTAssertEqual(Base45.encode([0x41, 0x42]), "BB8")
        XCTAssertEqual(Base45.encode(Array("Hello!!".utf8)), "%69 VD92EX0")
        XCTAssertEqual(try Base45.decode("BB8"), [0x41, 0x42])
        XCTAssertEqual(try Base45.decode("%69 VD92EX0"), Array("Hello!!".utf8))
    }

    func testAnOddTailUsesTheTwoCharacterForm() throws {
        let bytes = Array("apex".utf8)
        let encoded = Base45.encode(bytes)
        XCTAssertEqual(encoded.count, 6, "2 pairs -> 3 chars each")
        XCTAssertEqual(try Base45.decode(encoded), bytes)
    }

    func testNewlinesFromAScannerAreIgnored() throws {
        XCTAssertEqual(try Base45.decode("BB8\n"), [0x41, 0x42])
        XCTAssertEqual(try Base45.decode("BB\r\n8"), [0x41, 0x42])
    }

    func testABadLengthOrCharacterIsRefused() {
        XCTAssertThrowsError(try Base45.decode("B"))
        XCTAssertThrowsError(try Base45.decode("B!8"))
        XCTAssertEqual(try Base45.decode(""), [])
    }

    func testEveryByteValueRoundTrips() throws {
        let bytes = (0...255).map { UInt8($0) }
        XCTAssertEqual(try Base45.decode(Base45.encode(bytes)), bytes)
    }

    // MARK: - Custom icons

    func testABase64PackDecodesAndResolves() {
        let registry = CustomIconRegistry()
        let png = Data([0x89, 0x50, 0x4E, 0x47]).base64EncodedString()
        let decoded = registry.fromBase64(["brand": png, "broken": "not base64!!"])
        XCTAssertEqual(decoded.count, 1, "an undecodable entry is dropped, not fatal")
        XCTAssertEqual(decoded.first?.0, "brand")

        registry.setAll(decoded)
        XCTAssertTrue(registry.contains("brand"))
        XCTAssertEqual(registry.bytes("brand"), [0x89, 0x50, 0x4E, 0x47])
        XCTAssertEqual(registry.names(), ["brand"])

        registry.clear()
        XCTAssertFalse(registry.contains("brand"))
    }

    func testAddReplacesAndIgnoresBlankEntries() {
        let registry = CustomIconRegistry()
        registry.add(name: "a", bytes: [1])
        registry.add(name: "a", bytes: [2])
        registry.add(name: "  ", bytes: [3])
        registry.add(name: "b", bytes: [])
        XCTAssertEqual(registry.names(), ["a"])
        XCTAssertEqual(registry.bytes("a"), [2])
    }

    func testABundleIconPackIsLoadedFromItsFolder() throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-icons-\(UUID().uuidString)", isDirectory: true)
        let iconsDir = root.appendingPathComponent("icons", isDirectory: true)
        try FileManager.default.createDirectory(at: iconsDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }

        let png = Data([0x89, 0x50]).base64EncodedString()
        let doc = JsonValue.object([("brand", .string(png))])
        try doc.serialized.write(to: iconsDir.appendingPathComponent("icons.json"), atomically: true, encoding: .utf8)

        let registry = CustomIconRegistry()
        registry.load(from: root)
        XCTAssertEqual(registry.bytes("brand"), [0x89, 0x50])
    }
}

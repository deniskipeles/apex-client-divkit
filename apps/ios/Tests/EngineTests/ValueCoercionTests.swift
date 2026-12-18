import XCTest
import Contract
@testable import Engine

/// A number must never be reported as a boolean.
///
/// Darwin bridges `1` and `1.0` through `NSNumber`, so `value as? Bool` answers `true`. That
/// turned a cosine score of `1.0` into `true` on the macOS runner (the card then read `0`) and
/// rendered canonical JSON `1` as `"true"`, which breaks signature parity with Android and the
/// web.
final class ValueCoercionTests: XCTestCase {

    func testNumbersAreNotBooleans() {
        XCTAssertNil(ExactValue.bool(1.0 as Any))
        XCTAssertNil(ExactValue.bool(1 as Any))
        XCTAssertNil(ExactValue.bool(Int64(1) as Any))
        XCTAssertEqual(ExactValue.bool(true as Any), true)
        XCTAssertEqual(ExactValue.double(1.0 as Any), 1.0)
        XCTAssertEqual(ExactValue.int(1 as Any), 1)
    }

    func testHashableBoxIsUnwrapped() {
        XCTAssertEqual(ExactValue.int(AnyHashable(Int64(512))), 512)
        XCTAssertEqual(ExactValue.double(AnyHashable(1.0)), 1.0)
        XCTAssertEqual(ExactValue.bool(AnyHashable(true)), true)
        XCTAssertEqual(JsonValue.fromAny(AnyHashable(Int64(512))), .int(512))
    }

    func testJsonValueKeepsTheNumericType() {
        XCTAssertEqual(JsonValue.fromAny(1.0 as Any), .double(1.0))
        XCTAssertEqual(JsonValue.fromAny(1 as Any), .int(1))
        XCTAssertEqual(JsonValue.fromAny(true as Any), .bool(true))
        XCTAssertEqual(JsonValue.fromAny("1" as Any), .string("1"))
    }

    func testCanonicalJsonKeepsTheNumericType() {
        XCTAssertEqual(CanonicalJson.canonicalize(1), "1")
        XCTAssertEqual(CanonicalJson.canonicalize(Int64(1)), "1")
        XCTAssertEqual(CanonicalJson.canonicalize(1.0), "1")
        XCTAssertEqual(CanonicalJson.canonicalize(1.5), "1.5")
        XCTAssertEqual(CanonicalJson.canonicalize(true), "true")
        XCTAssertEqual(CanonicalJson.canonicalize(false), "false")
    }

    func testToolResultKeepsADoubleScore() async {
        let vector = await NativeToolsSuite.execute(
            url: "tools://vectorize/text",
            payload: .object([("text", .string("hello world"))]),
            tenantId: "acme_pos"
        )
        guard let b64 = vector.resultData["vector_b64"]?.stringOrNull else {
            return XCTFail("missing vector_b64")
        }
        let similarity = await NativeToolsSuite.execute(
            url: "tools://vectorize/similarity",
            payload: .object([("a", .string(b64)), ("b", .string(b64))]),
            tenantId: "acme_pos"
        )
        XCTAssertEqual(similarity.resultData["score"]?.doubleOrNull, 1.0)
    }
}

import XCTest
@testable import Engine

/// A payload `when` is the guard an action uses when it depends on a value an earlier action in
/// the same chain produces. DivKit answers `is_enabled` before the host handler runs, so that
/// guard is still its seed value and the action never reaches the engine. Mirrors Android's
/// `ActionGuardTest`.
final class ActionGuardTests: XCTestCase {

    private func payload(_ guardValue: JsonValue) -> JsonValue {
        .object([("when", guardValue), ("collection", .string("orders"))])
    }

    func testAnActionWithNoGuardRunsUnchanged() {
        let body: JsonValue = .object([("collection", .string("orders"))])
        XCTAssertEqual(ActionGuard.gate(body), body)
    }

    func testAFalseGuardSkipsTheAction() {
        XCTAssertNil(ActionGuard.gate(payload(.bool(false))))
        XCTAssertNil(ActionGuard.gate(payload(.string("false"))))
        XCTAssertNil(ActionGuard.gate(payload(.string(""))))
        XCTAssertNil(ActionGuard.gate(payload(.null)))
    }

    func testATrueGuardRunsAndTheKeyNeverReachesTheOp() {
        let body = ActionGuard.gate(payload(.bool(true)))
        XCTAssertEqual(body, .object([("collection", .string("orders"))]))
        XCTAssertNil(body?["when"])
    }

    func testTruthinessMatchesThePreview() {
        // `packages/pos-ui/src/android-runtime/values.ts#truthy`
        XCTAssertFalse(ActionGuard.truthy(.null))
        XCTAssertFalse(ActionGuard.truthy(.string("")))
        XCTAssertFalse(ActionGuard.truthy(.string("false")))
        XCTAssertFalse(ActionGuard.truthy(.string("FALSE")))
        XCTAssertFalse(ActionGuard.truthy(.string("0")))
        XCTAssertFalse(ActionGuard.truthy(.int(0)))
        XCTAssertFalse(ActionGuard.truthy(.double(0)))
        XCTAssertFalse(ActionGuard.truthy(.array([])))
        XCTAssertTrue(ActionGuard.truthy(.string("true")))
        XCTAssertTrue(ActionGuard.truthy(.string("yes")))
        XCTAssertTrue(ActionGuard.truthy(.int(1)))
        XCTAssertTrue(ActionGuard.truthy(.array([.string("a")])))
        XCTAssertTrue(ActionGuard.truthy(.object([("a", .int(1))])))
    }
}

import XCTest
@testable import Engine

final class ExpressionTests: XCTestCase {
    private let variables = [
        "user.top_routes_count": "5",
        "user.trip_fare": "120",
        "user.trip_method": "cash",
        "user.last_route_label": "Stage -> Market",
        "user.cart_lines_json": "[{\"sku\":\"ACM-101\"},{\"sku\":\"ACM-102\"}]",
        "owner.scan_state": "missing"
    ]

    func testStringConcatenationWithFunctionCalls() {
        let text = "@{'Top routes saved: ' + toString(toInteger(user.top_routes_count)) + ' ready in Trip'}"
        XCTAssertEqual(
            DivExpression.resolve(text, variables: variables),
            "Top routes saved: 5 ready in Trip"
        )
    }

    func testTernaryAndComparison() {
        XCTAssertEqual(
            DivExpression.resolve("@{user.trip_fare > 0 ? 'Save' : 'Enter fare'}", variables: variables),
            "Save"
        )
        XCTAssertEqual(
            DivExpression.resolve("@{user.trip_fare == 0 ? 'Save' : 'Enter fare'}", variables: variables),
            "Enter fare"
        )
    }

    func testArithmeticAndRounding() {
        XCTAssertEqual(DivExpression.resolve("@{user.trip_fare * 2}", variables: variables), "240")
        XCTAssertEqual(DivExpression.resolve("@{user.trip_fare / 5}", variables: variables), "24")
        XCTAssertEqual(DivExpression.resolve("@{round(7.6)}", variables: variables), "8")
        XCTAssertEqual(DivExpression.resolve("@{toInteger(7.9)}", variables: variables), "7")
    }

    func testLiteralTextSurvivesInterpolation() {
        XCTAssertEqual(
            DivExpression.resolve("Fare: @{user.trip_fare} TZS", variables: variables),
            "Fare: 120 TZS"
        )
        XCTAssertEqual(DivExpression.resolve("No expressions", variables: variables), "No expressions")
    }

    func testUnknownVariablesResolveToEmpty() {
        XCTAssertEqual(DivExpression.resolve("@{user.nope}", variables: variables), "")
        XCTAssertEqual(DivExpression.resolve("@{missing_fn(1)}", variables: variables), "")
    }

    func testContainsAndLength() {
        XCTAssertTrue(DivExpression.bool("@{contains(user.cart_lines_json, '\"sku\":\"ACM-101\"')}", variables: variables) ?? false)
        XCTAssertFalse(DivExpression.bool("@{contains(user.cart_lines_json, '\"sku\":\"ACM-999\"')}", variables: variables) ?? true)
        XCTAssertEqual(DivExpression.resolve("@{len(user.trip_method)}", variables: variables), "4")
    }

    func testBooleanOperators() {
        XCTAssertTrue(DivExpression.bool("@{user.trip_fare > 0 && owner.scan_state == 'missing'}", variables: variables) ?? false)
        XCTAssertFalse(DivExpression.bool("@{!(user.trip_fare > 0)}", variables: variables) ?? true)
        XCTAssertTrue(DivExpression.bool("@{user.trip_method == 'cash' || user.trip_method == 'card'}", variables: variables) ?? false)
    }

    func testCoalesceAndMinMax() {
        XCTAssertEqual(DivExpression.resolve("@{coalesce(user.missing, 'fallback')}", variables: variables), "fallback")
        XCTAssertEqual(DivExpression.resolve("@{min(3, 9)}", variables: variables), "3")
        XCTAssertEqual(DivExpression.resolve("@{max(3, 9)}", variables: variables), "9")
    }

    func testUnknownExpressionBodyIsEmpty() {
        XCTAssertEqual(DivExpression.evaluate("", variables: variables), .null)
        XCTAssertEqual(DivExpression.resolve("@{does_not_exist(1)}", variables: variables), "")
    }
}

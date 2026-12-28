import XCTest
@testable import Engine

/// `date://` ops must agree with the card's own date math, so the outputs are pinned rather
/// than merely checked for presence. Mirrors Android's `DateOpsTest`.
final class DateOpsTests: XCTestCase {

    private let utc = TimeZone(identifier: "UTC")!
    /// 2024-03-09T08:30:00Z
    private let now: Int64 = 1_709_973_000_000

    private func run(_ op: String, _ options: [String: String] = [:]) -> DateOps.Result {
        DateOps.run(operation: op, options: options, now: now, timeZone: utc)
    }

    func testNowReportsTheLocalCalendarAndEpoch() {
        let result = run("now")
        XCTAssertEqual(result.status, "SUCCESS")
        XCTAssertEqual(result.outputs["date"], .string("2024-03-09"))
        XCTAssertEqual(result.outputs["iso"], .string("2024-03-09T08:30:00Z"))
        XCTAssertEqual(result.outputs["epoch_ms"], .int(now))
        XCTAssertEqual(result.outputs["year"], .int(2024))
        XCTAssertEqual(result.outputs["month"], .int(3))
        XCTAssertEqual(result.outputs["day"], .int(9))
        XCTAssertEqual(result.outputs["day_of_week"], .int(7), "2024-03-09 is a Saturday")
    }

    func testNowHonoursTheRequestedFormat() {
        XCTAssertEqual(run("now", ["format": "dd/MM/yyyy"]).outputs["date"], .string("09/03/2024"))
        XCTAssertEqual(run("now", ["format": "HH:mm"]).outputs["date"], .string("08:30"))
    }

    func testParseAcceptsTheFormatsACardEmits() {
        XCTAssertEqual(run("parse", ["value": "2024-03-09"]).outputs["epoch_ms"], .int(1_709_942_400_000))
        XCTAssertEqual(run("parse", ["value": "1709942400000"]).outputs["epoch_ms"], .int(1_709_942_400_000))
        XCTAssertEqual(run("parse", ["value": "2024-03-09T08:30:00"]).outputs["epoch_ms"], .int(now))
        XCTAssertEqual(
            run("parse", ["value": "09/03/2024", "input_format": "dd/MM/yyyy"]).outputs["epoch_ms"],
            .int(1_709_942_400_000)
        )
    }

    func testAnUnparsableValueIsInvalidNotASilentNow() {
        let result = run("parse", ["value": "not a date"])
        XCTAssertEqual(result.status, "INVALID")
        XCTAssertFalse(result.ok)
        XCTAssertEqual(result.outputs["valid"], .bool(false))
        XCTAssertEqual(result.outputs["error"], .string("cannot parse date: not a date"))
    }

    func testFormatFallsBackToNowWhenTheValueIsBlank() {
        let result = run("format", ["format": "yyyy/MM/dd"])
        XCTAssertEqual(result.outputs["date"], .string("2024/03/09"))
        XCTAssertEqual(result.outputs["epoch_ms"], .int(now))
    }

    func testAddShiftsByCalendarUnits() {
        let result = run("add", ["value": "2024-01-31", "months": "1"])
        XCTAssertEqual(result.outputs["date"], .string("2024-02-29"), "a leap year clamps to the 29th")
        let withTime = run("add", ["value": "2024-03-09", "hours": "2", "minutes": "15"])
        XCTAssertEqual(withTime.outputs["date"], .string("2024-03-09 02:15"))
    }

    func testDiffAndCompareReportBothDirections() {
        let diff = run("diff", ["from": "2024-03-01", "to": "2024-03-09"])
        XCTAssertEqual(diff.outputs["diff"], .double(8))
        XCTAssertEqual(diff.outputs["days"], .int(8))
        XCTAssertEqual(diff.outputs["is_past"], .bool(false))

        XCTAssertEqual(run("compare", ["a": "2024-03-01", "b": "2024-03-09"]).outputs["relation"], .string("BEFORE"))
        XCTAssertEqual(run("compare", ["a": "2024-03-09", "b": "2024-03-09"]).outputs["relation"], .string("EQUAL"))
        let overdue = run("compare", ["a": "2024-03-01", "b": "2024-03-09"])
        XCTAssertEqual(overdue.outputs["is_overdue"], .bool(true))
    }

    func testAnUnknownOperationFails() {
        let result = run("tomorrow")
        XCTAssertEqual(result.status, "FAILED")
        XCTAssertEqual(result.outputs["error"], .string("unknown date operation: tomorrow"))
    }

    func testThePickerFormatMatchesTheMode() {
        XCTAssertEqual(DateOps.defaultFormat(mode: "date"), "yyyy-MM-dd")
        XCTAssertEqual(DateOps.defaultFormat(mode: "time"), "HH:mm")
        XCTAssertEqual(DateOps.defaultFormat(mode: "datetime"), "yyyy-MM-dd HH:mm")
    }

    func testTheRouterPublishesDateOutputsAsCardVariables() async {
        let state = EngineState()
        let router = EngineRouter(
            config: EngineConfig(tenantId: "t", schemaVersion: "v1", mode: .hybrid, edgeEndpoint: "https://e.test", capabilities: []),
            workspaceManager: WorkspaceManager(rootDir: NSTemporaryDirectory() + "apex-date-\(UUID().uuidString)", useMemory: true),
            registry: EngineRegistry(),
            state: state
        )
        let outcome = await router.handle(url: "date://parse?value=2024-03-09&out=user.picked", payload: JsonValue?.none)
        XCTAssertEqual(outcome, .handled)
        XCTAssertEqual(state.getVariable("user.picked"), .str("1709942400000"))
        XCTAssertEqual(state.getVariable("user.date_valid"), .str("true"))
    }

    func testTheRouterRefusesPickWithoutAHost() async {
        let state = EngineState()
        let router = EngineRouter(
            config: EngineConfig(tenantId: "t", schemaVersion: "v1", mode: .hybrid, edgeEndpoint: "https://e.test", capabilities: []),
            workspaceManager: WorkspaceManager(rootDir: NSTemporaryDirectory() + "apex-date-\(UUID().uuidString)", useMemory: true),
            registry: EngineRegistry(),
            state: state
        )
        let outcome = await router.handle(url: "date://pick?mode=date", payload: JsonValue?.none)
        XCTAssertEqual(outcome, .error("date://pick needs a host date picker"))
    }

    /// `date_input` on every card dispatches `date://pick`, so the dialog has to write the ISO
    /// the card stores and publish `user.date_status = PICKED` for the block's `on_change`.
    func testThePickerWritesItsResultThroughTheHost() async {
        defer { DatePickHost.shared.reset() }
        var requested: DatePickHost.Request?
        DatePickHost.shared.pick = { request in
            requested = request
            // 2024-03-09 in the host's zone.
            return DatePickHost.Picked(epochMillis: 1709942400000)
        }

        let state = EngineState()
        let router = EngineRouter(
            config: EngineConfig(tenantId: "t", schemaVersion: "v1", mode: .hybrid, edgeEndpoint: "https://e.test", capabilities: []),
            workspaceManager: WorkspaceManager(rootDir: NSTemporaryDirectory() + "apex-date-\(UUID().uuidString)", useMemory: true),
            registry: EngineRegistry(),
            state: state
        )
        let outcome = await router.handle(
            url: "date://pick?mode=date&out=user.sale_date&value=2024-01-05&min=2024-01-01&max=2025-12-31",
            payload: JsonValue?.none
        )
        XCTAssertEqual(outcome, .handled)
        XCTAssertEqual(requested?.mode, "date")
        XCTAssertEqual(requested?.minMillis, DateOps.parseValue("2024-01-01", zone: DatePickHost.zone()))
        XCTAssertEqual(requested?.maxMillis, DateOps.parseValue("2025-12-31", zone: DatePickHost.zone()))
        XCTAssertEqual(requested?.initialMillis, DateOps.parseValue("2024-01-05", zone: DatePickHost.zone()))

        let expected = DateOps.format(
            DateOps.date(1709942400000, DatePickHost.zone()),
            "yyyy-MM-dd",
            zone: DatePickHost.zone()
        )
        XCTAssertEqual(state.getVariable("user.sale_date"), .str(expected))
        XCTAssertEqual(state.getVariable("user.date_date"), .str(expected))
        XCTAssertEqual(state.getVariable("user.date_status"), .str("PICKED"))
        XCTAssertEqual(state.getVariable("user.date_epoch_ms"), .str("1709942400000"))
        XCTAssertNotNil(state.getVariable("user.date_iso"))
    }

    func testThePickerHonoursTheCardsFormat() async {
        defer { DatePickHost.shared.reset() }
        DatePickHost.shared.pick = { _ in DatePickHost.Picked(epochMillis: 1709942400000) }
        let state = EngineState()
        let router = EngineRouter(
            config: EngineConfig(tenantId: "t", schemaVersion: "v1", mode: .hybrid, edgeEndpoint: "https://e.test", capabilities: []),
            workspaceManager: WorkspaceManager(rootDir: NSTemporaryDirectory() + "apex-date-\(UUID().uuidString)", useMemory: true),
            registry: EngineRegistry(),
            state: state
        )
        _ = await router.handle(url: "date://pick?mode=date&format=dd%20MMM%20yyyy&out=user.sale_date", payload: JsonValue?.none)
        XCTAssertEqual(state.getVariable("user.sale_date"), .str("09 Mar 2024"))
    }

    func testACancelledPickerReportsCancelled() async {
        defer { DatePickHost.shared.reset() }
        DatePickHost.shared.pick = { _ in .cancelled }
        let state = EngineState()
        let router = EngineRouter(
            config: EngineConfig(tenantId: "t", schemaVersion: "v1", mode: .hybrid, edgeEndpoint: "https://e.test", capabilities: []),
            workspaceManager: WorkspaceManager(rootDir: NSTemporaryDirectory() + "apex-date-\(UUID().uuidString)", useMemory: true),
            registry: EngineRegistry(),
            state: state
        )
        let outcome = await router.handle(url: "date://pick?out=user.sale_date", payload: JsonValue?.none)
        guard case .error = outcome else { return XCTFail("a cancelled pick must not report success") }
        XCTAssertEqual(state.getVariable("user.date_status"), .str("CANCELLED"))
        XCTAssertNil(state.getVariable("user.sale_date"), "a cancel writes no value")
    }
}

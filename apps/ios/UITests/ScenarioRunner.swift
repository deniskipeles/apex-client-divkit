import XCTest

/// Generic XCUITest interpreter for the Python harness in `tools/ios_ui_debug`.
///
/// A simulator has no UIAutomator, so the accessibility tree has to be read from inside a UI
/// test. This runner executes a JSON scenario (same vocabulary as the Android harness) and
/// writes, for every step, a snapshot of the accessibility tree plus a screenshot. The Python
/// side owns the scenarios, the report and the failure messages; this file only drives the app
/// and records what it saw.
final class ScenarioRunner: XCTestCase {

    private struct Step {
        let index: Int
        let action: String
        let json: [String: Any]
    }

    private var app: XCUIApplication!
    private var bundleId = "io.apexkit.client.terminal"
    private var outputDirectory: URL!
    private var scenario: [String: Any] = [:]

    override func setUpWithError() throws {
        continueAfterFailure = true
        let environment = ProcessInfo.processInfo.environment
        guard let scenarioPath = environment["IOS_UI_DEBUG_SCENARIO"], !scenarioPath.isEmpty else {
            throw XCTSkip("IOS_UI_DEBUG_SCENARIO is not set: nothing to run")
        }
        guard let output = environment["IOS_UI_DEBUG_OUT"], !output.isEmpty else {
            throw XCTSkip("IOS_UI_DEBUG_OUT is not set: nothing to run")
        }
        outputDirectory = URL(fileURLWithPath: output, isDirectory: true)
        try FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)

        let data = try Data(contentsOf: URL(fileURLWithPath: scenarioPath))
        scenario = (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]

        if let requested = scenario["app"] as? String, !requested.isEmpty {
            bundleId = requested
        }
        app = XCUIApplication(bundleIdentifier: bundleId)
        app.launchEnvironment["APEX_UI_DEBUG"] = "1"
    }

    func testScenario() throws {
        var results: [[String: Any]] = []
        var failure: String?

        for (index, raw) in (scenario["steps"] as? [[String: Any]] ?? []).enumerated() {
            let step = Step(index: index, action: raw["action"] as? String ?? "?", json: raw)
            let started = ISO8601DateFormatter().string(from: Date())
            do {
                let detail = try perform(step)
                results.append([
                    "index": index,
                    "action": step.action,
                    "status": "ok",
                    "detail": detail,
                    "started": started
                ])
                record(step: step, label: String(format: "step_%02d", index))
            } catch {
                let message = "\(error)"
                results.append([
                    "index": index,
                    "action": step.action,
                    "status": "failed",
                    "detail": message,
                    "started": started
                ])
                failure = "step \(index) (\(step.action)) failed: \(message)"
                record(step: step, label: String(format: "failure_%02d", index))
                break
            }
        }

        writeReport(results: results, failure: failure)
        if let failure {
            XCTFail(failure)
        }
    }

    // MARK: - Steps

    private func perform(_ step: Step) throws -> String {
        switch step.action {
        case "launch":
            app.launch()
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 2)
            return "launched \(bundleId)"
        case "terminate":
            app.terminate()
            return "terminated"
        case "relaunch":
            app.terminate()
            app.launch()
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 2)
            return "relaunched"
        case "tap":
            let element = try resolve(step, requireHittable: true)
            element.tap()
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.6)
            return "tapped \(describe(element))"
        case "type":
            let element = try resolve(step, requireHittable: true)
            guard let text = (step.json["input"] as? String) ?? (step.json["value"] as? String) else {
                throw RunnerError("type needs 'input'")
            }
            element.tap()
            element.typeText(text)
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.4)
            return "typed \(text.count) characters into \(describe(element))"
        case "clear":
            let element = try resolve(step, requireHittable: true)
            element.tap()
            if let current = element.value as? String, !current.isEmpty {
                element.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
            }
            return "cleared \(describe(element))"
        case "swipe":
            let direction = step.json["direction"] as? String ?? "up"
            switch direction {
            case "down": app.swipeDown()
            case "left": app.swipeLeft()
            case "right": app.swipeRight()
            default: app.swipeUp()
            }
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.6)
            return "swiped \(direction)"
        case "scroll_to":
            let element = try scrollTo(step)
            return "found after scrolling: \(describe(element))"
        case "wait":
            _ = try wait(step, present: true)
            return "appeared: \(selector(step))"
        case "wait_gone":
            _ = try wait(step, present: false)
            return "disappeared: \(selector(step))"
        case "assert":
            let element = try assertPresent(step)
            return "present: \(describe(element))"
        case "assert_gone":
            if let element = firstMatch(step) {
                throw RunnerError("unexpected element \(describe(element))")
            }
            return "absent: \(selector(step))"
        case "assert_value":
            let element = try resolve(step, requireHittable: false)
            let expected = step.json["equals"] as? String ?? ""
            let actual = (element.value as? String) ?? element.label
            guard actual.contains(expected) else {
                throw RunnerError("value of \(describe(element)) is '\(actual)', expected to contain '\(expected)'")
            }
            return "value ok: \(actual)"
        case "screenshot":
            return "screenshot written"
        case "sleep":
            let seconds = step.json["seconds"] as? TimeInterval ?? 1
            Thread.sleep(forTimeInterval: seconds)
            return "slept \(seconds)s"
        case "back":
            let bar = app.navigationBars.firstMatch
            if bar.exists, bar.buttons.firstMatch.exists {
                bar.buttons.firstMatch.tap()
            } else {
                app.navigationBars.buttons.element(boundBy: 0).tap()
            }
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.6)
            return "went back"
        default:
            throw RunnerError("unknown action '\(step.action)'")
        }
    }

    // MARK: - Selectors

    private func selector(_ step: Step) -> String {
        var parts: [String] = []
        for key in ["id", "text", "contains", "regex", "label"] {
            if let value = step.json[key] as? String { parts.append("\(key)='\(value)'") }
        }
        return parts.isEmpty ? "<no selector>" : parts.joined(separator: " ")
    }

    private func matches(_ element: XCUIElement, _ step: Step) -> Bool {
        if let id = step.json["id"] as? String, element.identifier != id { return false }
        let label = element.label
        let value = (element.value as? String) ?? ""
        if let text = step.json["text"] as? String, !(label == text || value == text) { return false }
        if let contains = step.json["contains"] as? String,
           !(label.contains(contains) || value.contains(contains)) { return false }
        if let regex = step.json["regex"] as? String {
            let predicate = NSPredicate(format: "SELF MATCHES %@", regex)
            if !predicate.evaluate(with: label) && !predicate.evaluate(with: value) { return false }
        }
        if let labelText = step.json["label"] as? String, element.label != labelText { return false }
        return true
    }

    private func candidates() -> [XCUIElement] {
        app.descendants(matching: .any).allElementsBoundByIndex.filter { $0.exists }
    }

    private func firstMatch(_ step: Step) -> XCUIElement? {
        let index = step.json["index"] as? Int ?? 0
        let found = candidates().filter { matches($0, step) }
        guard found.indices.contains(index) else { return nil }
        return found[index]
    }

    private func resolve(_ step: Step, requireHittable: Bool) throws -> XCUIElement {
        guard let element = firstMatch(step) else {
            throw RunnerError("could not find \(selector(step)); visible:\n\(visibleSummary())")
        }
        if requireHittable && !element.isHittable {
            // A label inside a cell is often not hittable; tap the enclosing cell instead.
            if let cell = enclosingCell(element), cell.isHittable { return cell }
            throw RunnerError("\(describe(element)) is not hittable; visible:\n\(visibleSummary())")
        }
        return element
    }

    private func scrollTo(_ step: Step) throws -> XCUIElement {
        let attempts = step.json["max_swipes"] as? Int ?? 10
        for attempt in 0...attempts {
            if let element = firstMatch(step), element.isHittable { return element }
            if attempt == attempts { break }
            app.swipeUp()
            Thread.sleep(forTimeInterval: 0.3)
        }
        throw RunnerError("could not scroll to \(selector(step)); visible:\n\(visibleSummary())")
    }

    private func assertPresent(_ step: Step) throws -> XCUIElement {
        if let element = firstMatch(step) { return element }
        if step.json["scroll"] as? Bool == true {
            return try scrollTo(step)
        }
        _ = try wait(step, present: true)
        guard let element = firstMatch(step) else {
            throw RunnerError("could not find \(selector(step)); visible:\n\(visibleSummary())")
        }
        return element
    }

    private func wait(_ step: Step, present: Bool) throws -> Bool {
        let timeout = step.json["timeout"] as? TimeInterval ?? 15
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if (firstMatch(step) != nil) == present { return true }
            usleep(300_000)
        }
        throw RunnerError(
            present
                ? "timed out after \(Int(timeout))s waiting for \(selector(step)); visible:\n\(visibleSummary())"
                : "timed out after \(Int(timeout))s waiting for \(selector(step)) to disappear"
        )
    }

    /// The table cell that owns a label, so a tap lands on the row rather than the text.
    private func enclosingCell(_ element: XCUIElement) -> XCUIElement? {
        let cells = app.cells.allElementsBoundByIndex
        return cells.first { $0.frame.contains(element.frame.origin) && $0.exists }
    }

    // MARK: - Snapshots

    private func snapshotNodes() -> [[String: Any]] {
        candidates().prefix(400).map { element in
            let frame = element.frame
            return [
                "type": String(describing: element.elementType),
                "identifier": element.identifier,
                "label": element.label,
                "value": (element.value as? String) ?? "",
                "frame": [
                    "x": Double(frame.origin.x),
                    "y": Double(frame.origin.y),
                    "width": Double(frame.size.width),
                    "height": Double(frame.size.height)
                ],
                "enabled": element.isEnabled
            ]
        }
    }

    private func visibleSummary() -> String {
        snapshotNodes()
            .filter { !($0["label"] as? String ?? "").isEmpty || !($0["identifier"] as? String ?? "").isEmpty }
            .prefix(40)
            .map { node in
                let type = node["type"] as? String ?? "?"
                let identifier = node["identifier"] as? String ?? ""
                let label = node["label"] as? String ?? ""
                let value = node["value"] as? String ?? ""
                return "- \(type) id='\(identifier)' label='\(label)' value='\(value)'"
            }
            .joined(separator: "\n")
    }

    private func describe(_ element: XCUIElement) -> String {
        "(String(describing: element.elementType) id='\(element.identifier)' label='\(element.label)')"
    }

    private func record(step: Step, label: String) {
        let payload: [String: Any] = [
            "step": step.index,
            "action": step.action,
            "selector": selector(step),
            "nodes": snapshotNodes()
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: outputDirectory.appendingPathComponent("\(label).json"))
        }
        let screenshot = XCUIScreen.main.screenshot()
        try? screenshot.pngRepresentation.write(to: outputDirectory.appendingPathComponent("\(label).png"))
    }

    private func writeReport(results: [[String: Any]], failure: String?) {
        let payload: [String: Any] = [
            "scenario": scenario["name"] as? String ?? "scenario",
            "app": bundleId,
            "device": ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] ?? "simulator",
            "started": ISO8601DateFormatter().string(from: Date()),
            "ok": failure == nil,
            "failure": failure ?? "",
            "steps": results
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: outputDirectory.appendingPathComponent("report.json"))
        }
    }
}

struct RunnerError: Error, CustomStringConvertible {
    let message: String

    init(_ message: String) {
        self.message = message
    }

    var description: String { message }
}

import XCTest

/// Generic XCUITest interpreter for the Python harness in `tools/ios_ui_debug`.
///
/// A simulator has no UIAutomator, so the accessibility tree has to be read from inside a UI
/// test. This runner executes a JSON scenario (same vocabulary as the Android harness) and
/// writes, for every step, an atomic snapshot of the accessibility tree plus a screenshot. The
/// Python side owns the scenarios, the report and the failure messages; this file only drives
/// the app and records what it saw.
///
/// Matching and tapping both go through `app.snapshot()`. Querying `descendants(matching:)` and
/// then reading each element's frame raises "Failed to get matching snapshot: No matches found"
/// whenever the tree changes between the query and the read — which is exactly what a launcher
/// reload or a card re-render does. A snapshot is one atomic read; a tap then lands on the
/// recorded frame, so a label inside a cell taps the cell.
final class ScenarioRunner: XCTestCase {

    private struct Step {
        let index: Int
        let action: String
        let json: [String: Any]
    }

    /// One node of the recorded tree.
    private struct Node {
        let type: String
        let identifier: String
        let label: String
        let value: String
        let frame: CGRect
        let enabled: Bool

        var payload: [String: Any] {
            [
                "type": type,
                "identifier": identifier,
                "label": label,
                "value": value,
                "frame": [
                    "x": Double(frame.origin.x),
                    "y": Double(frame.origin.y),
                    "width": Double(frame.size.width),
                    "height": Double(frame.size.height)
                ],
                "enabled": enabled
            ]
        }

        var summary: String {
            var parts = [type]
            if !identifier.isEmpty { parts.append("id='\(identifier)'") }
            if !label.isEmpty { parts.append("label='\(label)'") }
            if !value.isEmpty { parts.append("value='\(value)'") }
            return parts.joined(separator: " ")
        }
    }

    private var app: XCUIApplication!
    private var bundleId = "io.apexkit.client.terminal"
    private var outputDirectory: URL!
    private var scenario: [String: Any] = [:]
    private var results: [[String: Any]] = []
    private var failure: String?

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
        // A failure must still leave a report behind: the Python side reads it to name the
        // step, the selector and the tree the assertion was decided against.
        defer { writeReport() }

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
            let node = try tapTarget(step)
            try tap(node)
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.6)
            return "tapped \(node.summary)"
        case "type":
            guard let text = (step.json["input"] as? String) ?? (step.json["value"] as? String) else {
                throw RunnerError("type needs 'input'")
            }
            let node = try require(step)
            try tap(node)
            app.typeText(text)
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.4)
            return "typed \(text.count) characters into \(node.summary)"
        case "clear":
            let node = try require(step)
            try tap(node)
            let current = node.value.isEmpty ? node.label : node.value
            if !current.isEmpty, current != "Text Field" {
                app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
            }
            return "cleared \(node.summary)"
        case "swipe":
            switch step.json["direction"] as? String ?? "up" {
            case "down": app.swipeDown()
            case "left": app.swipeLeft()
            case "right": app.swipeRight()
            default: app.swipeUp()
            }
            Thread.sleep(forTimeInterval: step.json["settle"] as? TimeInterval ?? 0.6)
            return "swiped"
        case "scroll_to":
            let node = try scrollTo(step)
            return "found after scrolling: \(node.summary)"
        case "wait":
            guard let node = try wait(step, present: true) else {
                throw RunnerError("timed out waiting for \(selector(step))")
            }
            return "appeared: \(node.summary)"
        case "wait_gone":
            _ = try wait(step, present: false)
            return "disappeared: \(selector(step))"
        case "assert":
            let node = try assertPresent(step)
            return "present: \(node.summary)"
        case "assert_gone":
            if let node = firstMatch(step) {
                throw RunnerError("unexpected element \(node.summary)")
            }
            return "absent: \(selector(step))"
        case "assert_value":
            let node = try require(step)
            let expected = step.json["equals"] as? String ?? ""
            let actual = node.value.isEmpty ? node.label : node.value
            guard actual.contains(expected) else {
                throw RunnerError("value of \(node.summary) is '\(actual)', expected to contain '\(expected)'")
            }
            return "value ok: \(actual)"
        case "screenshot":
            return "screenshot written"
        case "sleep":
            let seconds = step.json["seconds"] as? TimeInterval ?? 1
            Thread.sleep(forTimeInterval: seconds)
            return "slept \(seconds)s"
        case "back":
            try goBack(step)
            return "went back"
        default:
            throw RunnerError("unknown action '\(step.action)'")
        }
    }

    // MARK: - Tree

    /// `XCUIElement.ElementType` prints as `XCUIElementType(rawValue: 48)`; the names are what a
    /// report reader needs.
    private static func name(for type: XCUIElement.ElementType) -> String {
        let names: [XCUIElement.ElementType: String] = [
            .any: "any", .other: "other", .application: "application", .group: "group",
            .window: "window", .alert: "alert", .dialog: "dialog", .button: "button",
            .radioButton: "radioButton", .checkBox: "checkBox", .popUpButton: "popUpButton",
            .comboBox: "comboBox", .menuButton: "menuButton", .toolbarButton: "toolbarButton",
            .popover: "popover", .keyboard: "keyboard", .key: "key", .navigationBar: "navigationBar",
            .tabBar: "tabBar", .tabGroup: "tabGroup", .toolbar: "toolbar", .statusBar: "statusBar",
            .table: "table", .tableRow: "tableRow", .tableColumn: "tableColumn", .outline: "outline",
            .outlineRow: "outlineRow", .browser: "browser", .collectionView: "collectionView",
            .slider: "slider", .pageIndicator: "pageIndicator", .progressIndicator: "progressIndicator",
            .activityIndicator: "activityIndicator", .segmentedControl: "segmentedControl",
            .picker: "picker", .pickerWheel: "pickerWheel", .switch: "switch", .toggle: "toggle",
            .link: "link", .image: "image", .icon: "icon", .searchField: "searchField",
            .scrollView: "scrollView", .scrollBar: "scrollBar", .staticText: "staticText",
            .textField: "textField", .secureTextField: "secureTextField", .datePicker: "datePicker",
            .textView: "textView", .menu: "menu", .menuItem: "menuItem", .menuBar: "menuBar",
            .map: "map", .webView: "webView", .cell: "cell"
        ]
        return names[type] ?? "type(\(type.rawValue))"
    }

    /// One atomic read of the accessibility tree, flattened depth-first.
    private func snapshot() -> [Node] {
        guard let root = try? app.snapshot() else { return [] }
        var nodes: [Node] = []
        var stack: [XCUIElementSnapshot] = [root]
        while let current = stack.popLast() {
            nodes.append(
                Node(
                    type: ScenarioRunner.name(for: current.elementType),
                    identifier: current.identifier,
                    label: current.label,
                    value: (current.value as? String) ?? "",
                    frame: current.frame,
                    enabled: current.isEnabled
                )
            )
            stack.append(contentsOf: current.children.reversed())
        }
        return nodes
    }

    /// The node to tap, scrolled clear of the tab bar and the floating button first.
    ///
    /// A snapshot lists rows that are scrolled under the bottom bar, and their recorded frame sits
    /// behind it, so tapping the frame hit the tab bar and the tap silently did nothing (the
    /// launcher stayed put and the "hub" frame was a screenshot of the launcher).
    private func tapTarget(_ step: Step) throws -> Node {
        let attempts = step.json["max_swipes"] as? Int ?? 8
        let screen = app.frame
        for attempt in 0...attempts {
            let nodes = snapshot()
            if let node = firstMatch(step, in: nodes), isTappable(node, in: screen) {
                return node
            }
            if attempt == attempts { break }
            app.swipeUp()
            // A swipe during deceleration is read as a scroll stop, not a scroll, so the loop
            // burned its attempts and gave up on a card one flick away.
            Thread.sleep(forTimeInterval: 1.0)
        }
        throw RunnerError("could not scroll \(selector(step)) clear of the bottom bar; visible:\n\(visibleSummary(snapshot()))")
    }

    private func isTappable(_ node: Node, in screen: CGRect) -> Bool {
        let center = CGPoint(x: node.frame.midX, y: node.frame.midY)
        guard screen.contains(center) else { return false }
        // A control in the bottom strip *is* the chrome (a tab bar item, the floating action
        // button), so tap it where it is. A row or label recorded there is covered by that chrome
        // and has to scroll clear first. Node types print lower-cased (`button`, `tabbar`), and a
        // tab item can be an `other`, so the identifier decides too.
        let bottomChrome = node.type == "button" || node.type == "tabbar"
            || node.identifier.hasPrefix("nav_")
            || node.identifier.hasPrefix("hub_tab_")
            || node.identifier.hasPrefix("workspace_tab_")
        if bottomChrome { return true }
        return center.y < screen.maxY - 130
    }

    /// Back has to work where there is no navigation bar to tap.
    ///
    /// The workspace host hides the bar (Android draws a pill instead), so a pushed card's back
    /// control is the card's own button; a nav-bar tap on that screen threw "No matches found for
    /// Descendants matching type NavigationBar" and failed the whole scenario.
    private func goBack(_ step: Step) throws {
        let settle = step.json["settle"] as? TimeInterval ?? 0.6
        let bar = app.navigationBars.firstMatch
        if bar.exists, bar.buttons.firstMatch.exists, bar.buttons.firstMatch.isHittable {
            bar.buttons.firstMatch.tap()
        } else if let cardBack = backControl() {
            cardBack.tap()
        } else if let leading = snapshot().first(where: { $0.frame.minX < 80 && $0.frame.minY < 140 && $0.frame.minY > 40 }).map({ $0.frame }) {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
                .withOffset(CGVector(dx: leading.midX, dy: leading.midY))
                .tap()
        } else {
            // The interactive pop gesture is the last resort; it needs no button at all.
            app.swipeRight()
        }
        Thread.sleep(forTimeInterval: settle)
    }

    /// The card's own Back row, by identifier or by label.
    private func backControl() -> XCUIElement? {
        for identifier in ["card_back", "workspace_back", "tool_back"] {
            let element = app.descendants(matching: .any)[identifier]
            if element.exists, element.isHittable { return element }
        }
        let labelled = app.buttons.matching(NSPredicate(format: "label ==[c] 'Back'"))
        for index in 0..<labelled.count where labelled.element(boundBy: index).isHittable {
            return labelled.element(boundBy: index)
        }
        return nil
    }

    private func tap(_ node: Node) throws {
        let center = CGPoint(x: node.frame.midX, y: node.frame.midY)
        guard app.frame.contains(center) else {
            throw RunnerError("\(node.summary) is outside the screen at \(center); scroll it into view first")
        }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
            .withOffset(CGVector(dx: center.x, dy: center.y))
            .tap()
    }

    // MARK: - Selectors

    private func selector(_ step: Step) -> String {
        var parts: [String] = []
        for key in ["id", "text", "contains", "regex", "label"] {
            if let value = step.json[key] as? String { parts.append("\(key)='\(value)'") }
        }
        if let index = step.json["index"] as? Int { parts.append("index=\(index)") }
        if step.json["last"] as? Bool == true { parts.append("last") }
        return parts.isEmpty ? "<no selector>" : parts.joined(separator: " ")
    }

    private func matches(_ node: Node, _ step: Step) -> Bool {
        if let id = step.json["id"] as? String, node.identifier != id { return false }
        let haystack = [node.label, node.value]
        if let text = step.json["text"] as? String, !haystack.contains(text) { return false }
        if let contains = step.json["contains"] as? String,
           !haystack.contains(where: { $0.contains(contains) }) { return false }
        if let regex = step.json["regex"] as? String {
            let predicate = NSPredicate(format: "SELF MATCHES %@", regex)
            if !haystack.contains(where: { predicate.evaluate(with: $0) }) { return false }
        }
        if let label = step.json["label"] as? String, node.label != label { return false }
        return true
    }

    /// `index` picks the nth match; `last` picks the final one. A card repeats labels (the kiosk
    /// queue lists a Cancel per row, and the walk-in panel has its own), so the plain first match
    /// tapped a row button and left the panel open.
    private func firstMatch(_ step: Step, in nodes: [Node]? = nil) -> Node? {
        let found = (nodes ?? snapshot()).filter { matches($0, step) }
        if step.json["last"] as? Bool == true { return found.last }
        let index = step.json["index"] as? Int ?? 0
        guard found.indices.contains(index) else { return nil }
        return found[index]
    }

    private func require(_ step: Step) throws -> Node {
        let nodes = snapshot()
        guard let node = firstMatch(step, in: nodes) else {
            throw RunnerError("could not find \(selector(step)); visible:\n\(visibleSummary(nodes))")
        }
        return node
    }

    /// Scrolls until the node is on screen — down the list first, then back up.
    ///
    /// A scenario that opens the last workspace leaves the list at the bottom, so a later step
    /// looking for the second one swiped up (further down) for its whole budget and failed with
    /// the card sitting just above the fold.
    private func scrollTo(_ step: Step) throws -> Node {
        let attempts = step.json["max_swipes"] as? Int ?? 10
        let screen = app.frame
        for direction in ["up", "down"] {
            for attempt in 0...attempts {
                let nodes = snapshot()
                if let node = firstMatch(step, in: nodes),
                   screen.contains(CGPoint(x: node.frame.midX, y: node.frame.midY)) {
                    return node
                }
                if attempt == attempts { break }
                if direction == "up" { app.swipeUp() } else { app.swipeDown() }
                // A swipe during deceleration is read as a scroll stop, so each one waits.
                Thread.sleep(forTimeInterval: 1.0)
            }
        }
        throw RunnerError("could not scroll to \(selector(step)); visible:\n\(visibleSummary(snapshot()))")
    }

    private func assertPresent(_ step: Step) throws -> Node {
        if let node = firstMatch(step) { return node }
        if step.json["scroll"] as? Bool == true {
            return try scrollTo(step)
        }
        guard let node = try wait(step, present: true) else {
            throw RunnerError("could not find \(selector(step)); visible:\n\(visibleSummary(snapshot()))")
        }
        return node
    }

    @discardableResult
    private func wait(_ step: Step, present: Bool) throws -> Node? {
        let timeout = step.json["timeout"] as? TimeInterval ?? 15
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let nodes = snapshot()
            let found = firstMatch(step, in: nodes)
            if (found != nil) == present { return found }
            usleep(300_000)
        }
        throw RunnerError(
            present
                ? "timed out after \(Int(timeout))s waiting for \(selector(step)); visible:\n\(visibleSummary(snapshot()))"
                : "timed out after \(Int(timeout))s waiting for \(selector(step)) to disappear"
        )
    }

    private func visibleSummary(_ nodes: [Node]) -> String {
        nodes
            .filter { !$0.label.isEmpty || !$0.identifier.isEmpty }
            .prefix(40)
            .map { "  - \($0.summary)" }
            .joined(separator: "\n")
    }

    // MARK: - Artifacts

    private func record(step: Step, label: String) {
        let payload: [String: Any] = [
            "step": step.index,
            "action": step.action,
            "selector": selector(step),
            "nodes": snapshot().map(\.payload)
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: outputDirectory.appendingPathComponent("\(label).json"))
        }
        let screenshot = XCUIScreen.main.screenshot()
        try? screenshot.pngRepresentation.write(to: outputDirectory.appendingPathComponent("\(label).png"))
    }

    private func writeReport() {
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

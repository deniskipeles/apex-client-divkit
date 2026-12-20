import XCTest
@testable import Engine

/// The About screen reports the build and the architecture it runs as. Mirrors the Android
/// `AppInfoTest`, where the architecture is the installed APK's ABI rather than the device's
/// preferred one.
final class AppInfoTests: XCTestCase {

    func testVersionLabelKeepsTheBuildNumber() {
        XCTAssertEqual(AppInfo.versionLabel(name: "1.0", build: "1"), "1.0 (1)")
        XCTAssertEqual(AppInfo.versionLabel(name: " 2.4-dev ", build: "42"), "2.4-dev (42)")
        XCTAssertEqual(AppInfo.versionLabel(name: "", build: "7"), "unknown (7)")
        XCTAssertEqual(AppInfo.versionLabel(name: nil, build: nil), "unknown")
        XCTAssertEqual(AppInfo.versionLabel(name: "1.0", build: "  "), "1.0")
    }

    func testArchitectureNamesTheBuildAndItsHost() {
        XCTAssertEqual(AppInfo.architecture(simulator: false, arm64: true), "arm64 (device)")
        XCTAssertEqual(AppInfo.architecture(simulator: true, arm64: true), "arm64 (simulator)")
        XCTAssertEqual(AppInfo.architecture(simulator: true, arm64: false), "x86_64 (simulator)")
    }

    func testTheCurrentBuildReportsOneOfTheKnownForms() {
        let value = AppInfo.currentArchitecture()
        XCTAssertTrue(value.hasSuffix("(device)") || value.hasSuffix("(simulator)"), value)
        XCTAssertTrue(value.hasPrefix("arm64") || value.hasPrefix("x86_64"), value)
    }
}

/// `Workspace Settings` rebuilds a session from the entry, so the entry has to carry the new
/// permission set and the capability set the router enforces.
final class WorkspaceEntryToolsTests: XCTestCase {

    private func entry(capabilities: [String] = ["db"]) -> WorkspaceEntry {
        let manifest: JsonValue = .object([
            ("id", .string("owner_pos")),
            ("capabilities", .array(capabilities.map { JsonValue.string($0) }))
        ])
        let bundle = WorkspaceBundle(manifest: manifest, hub: .object([]), origin: "builtin")
        return WorkspaceEntry(
            bundle: bundle,
            title: "Apex POS Terminal",
            subtitle: "Front of house",
            terminal: "POS-TERM-01",
            accent: "#0EA5E9",
            versionLabel: "v1.0.0",
            origin: "builtin",
            clientId: "workspace://abc",
            workspaceKey: "wskey_abc",
            mode: .hybrid,
            capabilities: Set(capabilities),
            tools: WorkspaceToolPermissions(),
            unread: 0,
            access: .granted(expiresAt: nil)
        )
    }

    func testEnablingAToolAddsItsCapabilityAndKeepsIdentity() {
        let tools = WorkspaceToolPermissions(hapticVibration: true, cameraBarcodeScanner: true)
        let updated = entry().withTools(tools)

        XCTAssertTrue(updated.capabilities.contains("haptics"))
        XCTAssertTrue(updated.capabilities.contains("scanner"))
        XCTAssertTrue(updated.capabilities.contains("db"), "bundle capabilities survive")
        XCTAssertEqual(updated.tools.activeCount, 2)
        XCTAssertEqual(updated.id, "owner_pos")
        XCTAssertEqual(updated.workspaceKey, "wskey_abc")
        XCTAssertEqual(updated.mode, .hybrid)
    }

    func testDisablingTheScannerDropsItsCapability() {
        let enabled = entry(capabilities: ["db", "scanner"]).withTools(WorkspaceToolPermissions(cameraBarcodeScanner: true))
        XCTAssertTrue(enabled.capabilities.contains("scanner"))

        let disabled = enabled.withTools(WorkspaceToolPermissions(cameraBarcodeScanner: false))
        XCTAssertFalse(disabled.capabilities.contains("scanner"))
        XCTAssertTrue(disabled.capabilities.contains("db"))
    }
}

import XCTest
@testable import Engine

/// Dev authoring: a gateway bundle lands in `filesDir/workspaces/<id>`, outranks the packaged
/// copy, and `unload` puts the packaged one back. Mirrors Android's `DevWorkspaceImportTest`.
final class DevWorkspaceImportTests: XCTestCase {

    private var filesDir: URL!

    override func setUpWithError() throws {
        filesDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("apex-import-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: filesDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: filesDir)
    }

    private var fixture: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("Fixtures/workspace-folder.zip")
    }

    private func bundleDocument(id: String = "gateway_ws", title: String = "Gateway Workspace") -> String {
        """
        {
          "format": "apex.workspace.bundle/1",
          "manifest": { "id": "\(id)", "title": "\(title)", "version": { "major": 3, "minor": 1, "patch": 0 } },
          "hub": { "type": "container", "items": [] },
          "cards": [
            { "name": "home", "body": { "type": "container", "items": [] } },
            { "name": "trip", "body": { "type": "container", "items": [] } }
          ],
          "collections": [
            { "name": "routes", "fields": [] }
          ]
        }
        """
    }

    private func readImported(_ id: String, _ relative: String) -> String? {
        let url = WorkspaceRepository.importRoot(filesDir)
            .appendingPathComponent(id, isDirectory: true)
            .appendingPathComponent(relative)
        return try? String(contentsOf: url, encoding: .utf8)
    }

    // MARK: - Bundle documents

    func testABundleDocumentIsMaterialisedAndReadBack() throws {
        let outcome = DevWorkspaceImport.importBundleText(
            workspaceId: "",
            text: bundleDocument(),
            filesDir: filesDir
        )
        XCTAssertTrue(outcome.ok, outcome.message)
        XCTAssertEqual(outcome.id, "gateway_ws")
        XCTAssertEqual(outcome.message, "gateway_ws loaded from gateway (2 card(s))")

        XCTAssertNotNil(readImported("gateway_ws", "workspace.json"))
        XCTAssertNotNil(readImported("gateway_ws", "card.json"))
        XCTAssertNotNil(readImported("gateway_ws", "tools/home.json"))
        XCTAssertNotNil(readImported("gateway_ws", "tools/trip.json"))
        XCTAssertNotNil(readImported("gateway_ws", "collections/routes.json"))
        let index = try XCTUnwrap(readImported("gateway_ws", "collections/index.json"))
        XCTAssertTrue(index.contains("\"routes.json\""), index)

        let repo = WorkspaceRepository.dev(filesDir: filesDir)
        let report = repo.loadAll()
        XCTAssertEqual(report.bundles.map(\.id), ["gateway_ws"])
        XCTAssertEqual(report.bundles.first?.title, "Gateway Workspace")
        XCTAssertEqual(report.bundles.first?.origin, "imported")
        XCTAssertEqual(report.bundles.first?.versionLabel, "v3.1.0")
    }

    func testAnExplicitIdOverridesTheBundlesOwn() throws {
        let outcome = DevWorkspaceImport.importBundleText(
            workspaceId: "renamed_ws",
            text: bundleDocument(),
            filesDir: filesDir
        )
        XCTAssertTrue(outcome.ok, outcome.message)
        XCTAssertEqual(outcome.id, "renamed_ws")
        XCTAssertNotNil(readImported("renamed_ws", "workspace.json"))
        XCTAssertNil(readImported("gateway_ws", "workspace.json"))

        let repo = WorkspaceRepository.dev(filesDir: filesDir)
        XCTAssertEqual(repo.loadAll().bundles.map(\.id), ["renamed_ws"])
    }

    func testAnImportReplacesThePreviousCopyInsteadOfMerging() throws {
        _ = DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir)
        XCTAssertNotNil(readImported("gateway_ws", "tools/trip.json"))

        let smaller = """
        {
          "format": "apex.workspace.bundle/1",
          "manifest": { "id": "gateway_ws", "title": "Slim" },
          "hub": { "type": "container", "items": [] },
          "cards": [ { "name": "home", "body": { "type": "container", "items": [] } } ],
          "collections": []
        }
        """
        let outcome = DevWorkspaceImport.importBundleText(workspaceId: "", text: smaller, filesDir: filesDir)
        XCTAssertTrue(outcome.ok, outcome.message)
        XCTAssertNil(readImported("gateway_ws", "tools/trip.json"), "a dropped card must not survive")
    }

    func testTextThatIsNotABundleIsRefused() {
        let outcome = DevWorkspaceImport.importBundleText(workspaceId: "", text: "{}", filesDir: filesDir)
        XCTAssertFalse(outcome.ok)
        XCTAssertTrue(outcome.message.hasPrefix("not a workspace bundle"), outcome.message)
    }

    func testProductionBuildsRefuseEveryImport() {
        for outcome in [
            DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir, devMode: false),
            DevWorkspaceImport.importCard(workspaceId: "x", fileName: "c", text: "{}", filesDir: filesDir, devMode: false),
            DevWorkspaceImport.importCollection(workspaceId: "x", text: "{}", filesDir: filesDir, devMode: false),
            DevWorkspaceImport.importZip(workspaceId: "", zip: Data(), filesDir: filesDir, devMode: false),
        ] {
            XCTAssertFalse(outcome.ok)
            XCTAssertEqual(outcome.message, "imports are disabled in production builds")
        }
    }

    // MARK: - Zips

    func testAWorkspaceZipNamesItsOwnWorkspaceAndToleratesAWrappingDirectory() throws {
        let outcome = DevWorkspaceImport.importFromBytes(
            workspaceId: "",
            body: try Data(contentsOf: fixture),
            filesDir: filesDir
        )
        XCTAssertTrue(outcome.ok, outcome.message)
        XCTAssertEqual(outcome.id, "zip_ws")
        XCTAssertNotNil(readImported("zip_ws", "tools/home.json"))
        XCTAssertEqual(readImported("zip_ws", "collections/index.json")?.contains("routes.json"), true)
    }

    func testAnApxwBlobIsSentToTheUpdatePathInsteadOfBeingImported() {
        var blob = Data("APXW".utf8)
        blob.append(1)
        blob.append(contentsOf: [UInt8](repeating: 0, count: 40))

        let outcome = DevWorkspaceImport.importFromBytes(workspaceId: "", body: blob, filesDir: filesDir)
        XCTAssertFalse(outcome.ok)
        XCTAssertTrue(outcome.message.contains("encrypted workspace.bin"), outcome.message)
    }

    func testAZipWithoutAWorkspaceJsonIsRefused() throws {
        let zip = try WorkspaceZip.write([WorkspaceZip.Entry(name: "readme.json", bytes: Data("{}".utf8))])
        let outcome = DevWorkspaceImport.importZip(workspaceId: "", zip: zip, filesDir: filesDir)
        XCTAssertFalse(outcome.ok)
        XCTAssertEqual(outcome.message, "workspace zip has no workspace.json")
    }

    // MARK: - Cards and collections

    func testACardIsAddedToTheManifestOrder() throws {
        _ = DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir)

        let card = #"{ "type": "container", "items": [ { "type": "text", "text": "hi" } ] }"#
        let outcome = DevWorkspaceImport.importCard(
            workspaceId: "gateway_ws",
            fileName: "extra/card.json",
            text: card,
            filesDir: filesDir
        )
        XCTAssertTrue(outcome.ok, outcome.message)
        XCTAssertEqual(outcome.message, "card 'card' loaded into gateway_ws")
        XCTAssertEqual(readImported("gateway_ws", "tools/card.json"), card)

        let manifest = try XCTUnwrap(readImported("gateway_ws", "workspace.json"))
        XCTAssertTrue(manifest.contains("\"home\""), manifest)
        XCTAssertTrue(manifest.contains("\"card\""), manifest)
        let repo = WorkspaceRepository.dev(filesDir: filesDir)
        XCTAssertEqual(repo.loadAll().bundles.first?.cardNames, ["home", "trip", "card"])
    }

    func testSomethingThatIsNotADivKitDocumentIsRefused() throws {
        _ = DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir)
        let outcome = DevWorkspaceImport.importCard(
            workspaceId: "gateway_ws",
            fileName: "nope",
            text: #"{ "hello": "world" }"#,
            filesDir: filesDir
        )
        XCTAssertFalse(outcome.ok)
        XCTAssertEqual(outcome.message, "card must be a DivKit document ('type' or 'card' missing)")
    }

    func testACollectionPackageAddsEveryDocumentToTheIndex() throws {
        _ = DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir)
        let package = """
        { "schema": { "collections": [
            { "name": "trips", "fields": [] },
            { "name": "expenses", "fields": [] }
        ] } }
        """
        let outcome = DevWorkspaceImport.importCollection(
            workspaceId: "gateway_ws",
            text: package,
            filesDir: filesDir
        )
        XCTAssertTrue(outcome.ok, outcome.message)
        XCTAssertEqual(outcome.message, "collection trips.json, expenses.json loaded into gateway_ws")

        let index = try XCTUnwrap(readImported("gateway_ws", "collections/index.json"))
        XCTAssertTrue(index.contains("routes.json"), index)
        XCTAssertTrue(index.contains("trips.json"), index)
        XCTAssertTrue(index.contains("expenses.json"), index)
    }

    func testACollectionWithoutANameOrSchemaIsRefused() throws {
        _ = DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir)
        let outcome = DevWorkspaceImport.importCollection(
            workspaceId: "gateway_ws",
            text: #"{ "fields": [] }"#,
            filesDir: filesDir
        )
        XCTAssertFalse(outcome.ok)
        XCTAssertEqual(outcome.message, "collection needs 'name' or a 'schema.collections' array")
    }

    // MARK: - Catalogue and unload

    func testTheGatewayCatalogueIsParsed() {
        let catalogue = """
        { "workspaces": [
            { "slug": "owner-pos", "title": "Owner POS", "subtitle": "kiosk" },
            { "slug": "motorbike" },
            { "title": "no slug" }
        ] }
        """
        let parsed = DevWorkspaceImport.parseCatalogue(catalogue)
        XCTAssertEqual(parsed.map(\.slug), ["owner-pos", "motorbike"])
        XCTAssertEqual(parsed.first?.title, "Owner POS")
        XCTAssertEqual(parsed.first?.subtitle, "kiosk")
        XCTAssertEqual(parsed.last?.title, "")
        XCTAssertTrue(DevWorkspaceImport.parseCatalogue("not json").isEmpty)
    }

    func testUnloadRemovesTheImportAndReportsWhenThereWasNone() throws {
        _ = DevWorkspaceImport.importBundleText(workspaceId: "", text: bundleDocument(), filesDir: filesDir)
        XCTAssertTrue(DevWorkspaceImport.unload(workspaceId: "gateway_ws", filesDir: filesDir).ok)
        XCTAssertNil(readImported("gateway_ws", "workspace.json"))
        XCTAssertTrue(WorkspaceRepository.dev(filesDir: filesDir).loadAll().bundles.isEmpty)

        let again = DevWorkspaceImport.unload(workspaceId: "gateway_ws", filesDir: filesDir)
        XCTAssertFalse(again.ok)
        XCTAssertEqual(again.message, "gateway_ws has no imported copy")
    }
}

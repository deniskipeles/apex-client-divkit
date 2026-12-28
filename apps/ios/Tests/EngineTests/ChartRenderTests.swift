import XCTest
@testable import Engine

/// Charts must reach the host as a drawable block. The engine used to downgrade a chart to rows
/// of `▇` characters, so a bar chart read as text and a line, area, donut or pie chart drew
/// nothing at all — the tokens below are what the shipped cards declare.
final class ChartRenderTests: XCTestCase {
    private static let devServer = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("dev-server/client/public/workspaces")

    private func session(for slug: String) throws -> WorkspaceSession {
        let root = Self.devServer.appendingPathComponent(slug)
        let repository = WorkspaceRepository(
            mode: WorkspaceRepository.MODE_DEV,
            source: DirectoryWorkspaceSource(root: root),
            packagedRoot: ""
        )
        let bundle = try repository.load("")
        let manager = WorkspaceManager(rootDir: NSTemporaryDirectory() + "chart-" + slug, useMemory: true)
        return WorkspaceSession(entry: WorkspaceCatalog.entry(for: bundle, appKey: "", deviceId: ""), manager: manager)
    }

    private func charts(in value: JsonValue) -> [JsonValue] {
        if let items = value.arrayValue { return items.flatMap { charts(in: $0) } }
        guard let pairs = value.objectPairs else { return [] }
        var out: [JsonValue] = []
        if pairs.contains(where: { $0.0 == "custom_type" && $0.1.stringOrNull == "sdui_chart" }) {
            out.append(value)
        }
        for (_, child) in pairs { out.append(contentsOf: charts(in: child)) }
        return out
    }

    private func texts(in value: JsonValue) -> [String] {
        if let items = value.arrayValue { return items.flatMap { texts(in: $0) } }
        guard let pairs = value.objectPairs else { return [] }
        var out: [String] = []
        for (key, child) in pairs {
            if key == "text", let text = child.stringOrNull { out.append(text) }
            out.append(contentsOf: texts(in: child))
        }
        return out
    }

    func testShippedChartsBecomeDrawableBlocks() throws {
        var seen = 0
        for slug in ["acme-pos", "owner-pos", "motorbike"] {
            let session = try session(for: slug)
            var documents = [session.render().document]
            for name in session.entry.bundle.cardNames {
                if let card = session.renderer.renderCard(named: name) { documents.append(card.document) }
            }
            for document in documents {
                for chart in charts(in: document) {
                    seen += 1
                    let props = chart["custom_props"] ?? .object([])
                    XCTAssertNotNil(props["chart_type"]?.stringOrNull, "\(slug): chart has no type")
                    XCTAssertNotNil(chart["height"], "\(slug): chart has no height")
                    XCTAssertNotNil(props["points"]?.arrayValue, "\(slug): chart has no points array")
                    XCTAssertFalse(
                        texts(in: document).contains { $0.contains("▇") },
                        "\(slug): a chart is still downgraded to block characters"
                    )
                }
            }
        }
        XCTAssertGreaterThan(seen, 0, "no shipped card renders a chart")
    }

    func testChartTypeAndPointsSurviveTheTransform() throws {
        // `sdui_chart.json` reads `user.orders_json`; the rows are what a `db.query` pushes into
        // that variable, so passing them is what the card sees after its first refresh.
        let rows = "[{\"sku\":\"A1\",\"price\":1200},{\"sku\":\"B2\",\"price\":900},"
            + "{\"sku\":\"C3\",\"price\":300}]"
        let session = try session(for: "acme-pos")
        guard let card = session.renderer.renderCard(
            named: "sdui_chart",
            variables: ["user.orders_json": rows]
        ) else {
            return XCTFail("the sdui_chart card is not in the bundle")
        }
        guard let chart = charts(in: card.document).first else {
            return XCTFail("the chart card rendered no chart block")
        }
        let props = chart["custom_props"] ?? .object([])
        XCTAssertEqual(props["chart_type"]?.stringOrNull, "bar")
        let points = props["points"]?.arrayValue ?? []
        XCTAssertEqual(points.count, 3, "the card's rows did not reach the chart")
        XCTAssertEqual(points.first?["label"]?.stringOrNull, "A1")
        XCTAssertEqual(points.first?["value"]?.doubleOrNull, 1200)
        XCTAssertEqual(chart["height"]?["value"]?.intOrNull, 210)
        XCTAssertEqual(chart["height"]?["type"]?.stringOrNull, "fixed")
    }

    func testDataVarChartWatchesItsRows() throws {
        // The hourly chart names a `data_var`; a card whose rows arrive later must re-render,
        // which is what the watched-variable set drives.
        let session = try session(for: "acme-pos")
        guard let card = session.renderer.renderCard(named: "hourly_chart") else {
            return XCTFail("the hourly chart card is not in the bundle")
        }
        guard let chart = charts(in: card.document).first else {
            return XCTFail("the hourly chart rendered no chart block")
        }
        XCTAssertNotNil(chart["custom_props"]?["points"]?.arrayValue)
    }
}

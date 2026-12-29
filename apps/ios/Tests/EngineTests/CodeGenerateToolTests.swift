import XCTest
@testable import Engine
import Contract

/// Symbol generation. The linear formats are encoded here, so their module patterns are pinned
/// against an independent encoder (`python-barcode`) rather than against this implementation —
/// a transposed table would otherwise round-trip with itself and still scan as the wrong digits.
final class CodeGenerateToolTests: XCTestCase {

    private func generate(_ args: [String: String]) async -> [String: AnyHashable]? {
        let result = await CodeGenerateTool().invoke(
            args: ToolArgs(args),
            ctx: ToolContext(workspaceId: "acme_pos")
        )
        if case let .success(map) = result { return map }
        return nil
    }

    private func matrix(_ data: [String: AnyHashable]?) -> String? {
        data?["matrix"] as? String
    }

    /// EAN-13 `9780201633610`, as produced by `python-barcode`.
    private let ean13Reference =
        "10101110110001001010011100100110100111001100101010101000010000101000010101000011001101110010101"
    /// EAN-8 `9638507`, as produced by `python-barcode`.
    private let ean8Reference =
        "1010001011010111101111010110111010101001110111001010001001011100101"
    /// UPC-A `036000291452` (12 digits, check digit included), as produced by `python-barcode`.
    private let upcAReference =
        "10100011010111101010111100011010001101000110101010110110011101001100110101110010011101101100101"

    func testEan13MatchesTheReferenceEncoder() async {
        let data = await generate([
            "content": "978020163361", "format": "EAN_13", "width": "95", "height": "40", "margin": "0",
        ])
        XCTAssertEqual(data?["status"] as? String, "SUCCESS")
        XCTAssertEqual(data?["format"] as? String, "EAN_13")
        XCTAssertEqual(data?["kind"] as? String, "1D")
        XCTAssertEqual(data?["matrix_rows"] as? Int64, 40)
        XCTAssertEqual(data?["matrix_cols"] as? Int64, 95)
        // One module per pixel at width 950 over 95 modules.
        XCTAssertEqual(matrix(data)?.split(separator: "\n").first.map(String.init), ean13Reference)
    }

    func testEan13AcceptsTheCheckDigitAndRejectsAWrongOne() async {
        let withCheck = await generate(["content": "9780201633610", "format": "EAN_13", "width": "95", "margin": "0"])
        XCTAssertEqual(matrix(withCheck)?.split(separator: "\n").first.map(String.init), ean13Reference)

        let wrong = await generate(["content": "9780201633611", "format": "EAN_13"])
        XCTAssertNil(wrong, "a mismatched check digit must fail instead of encoding a different code")
    }

    func testEan8MatchesTheReferenceEncoder() async {
        let data = await generate(["content": "9638507", "format": "EAN_8", "width": "67", "height": "20", "margin": "0"])
        XCTAssertEqual(data?["matrix_cols"] as? Int64, 67)
        XCTAssertEqual(matrix(data)?.split(separator: "\n").first.map(String.init), ean8Reference)
    }

    func testUpcAMatchesTheReferenceEncoder() async {
        let data = await generate(["content": "03600029145", "format": "UPC_A", "width": "95", "height": "20", "margin": "0"])
        XCTAssertEqual(matrix(data)?.split(separator: "\n").first.map(String.init), upcAReference)
    }

    func testQuietZoneIsAppliedInModules() async {
        let none = await generate(["content": "978020163361", "format": "EAN_13", "width": "95", "margin": "0"])
        let quiet = await generate(["content": "978020163361", "format": "EAN_13", "width": "300", "margin": "4"])
        XCTAssertEqual(none?["matrix_cols"] as? Int64, 95)
        // A 4-module quiet zone is 32 narrow modules on each side of a 95-module symbol.
        XCTAssertEqual(quiet?["matrix_cols"] as? Int64, 95 + 64)
        let quietRow = matrix(quiet)?.split(separator: "\n").first.map(String.init) ?? ""
        XCTAssertTrue(quietRow.hasPrefix(String(repeating: "0", count: 32)), "a 4-module quiet zone is 32 modules wide")
    }

    func testUnknownOrUnsupportedSymbologyRefuses() async {
        // The 2D matrix generators come from the platform; a build without them must refuse
        // rather than report a symbol it cannot draw.
        let qr = await CodeGenerateTool().invoke(
            args: ToolArgs(["content": "https://example.com/order/1", "format": "qr"]),
            ctx: ToolContext()
        )
        #if canImport(CoreImage)
        if case let .success(map) = qr {
            XCTAssertEqual(map["format"] as? String, "QR_CODE")
            XCTAssertEqual(map["kind"] as? String, "2D")
            // A matrix of zeros is what a generator mask read back without a paper colour
            // produces: the card then draws a plain white square. Every QR opens with a
            // 7-module finder pattern, so a real symbol has dark modules from the first row.
            let rows = (map["matrix"] as? String ?? "").split(separator: "\n")
            XCTAssertGreaterThan(rows.count, 20)
            XCTAssertTrue(rows.contains { $0.contains("1") }, "a QR with no dark module is a blank square")
            XCTAssertTrue((rows.first ?? "").contains("1111111"), "the top-left finder pattern is missing")
        } else {
            XCTFail("the platform generator must produce a QR symbol")
        }
        #else
        guard case .unsupported = qr else { return XCTFail("no matrix encoder must refuse") }
        #endif

        let aztec = await CodeGenerateTool().invoke(
            args: ToolArgs(["content": "42", "format": "aztec"]),
            ctx: ToolContext()
        )
        #if !canImport(CoreImage)
        guard case .unsupported = aztec else { return XCTFail("Aztec has no portable encoder") }
        #endif
    }

    func testCodeGenerateIsReachableThroughTheToolsUrl() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://code-generate/generate?format=EAN_13",
            payload: .object([("content", .string("978020163361"))]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.resultData["format"]?.stringOrNull, "EAN_13")
        XCTAssertEqual(outcome.outputVariables["user.code_content"], .str("978020163361"))
    }

    func testMatrixIsReportedAsRowsOfBits() async {
        let data = await generate(["content": "978020163361", "format": "EAN_13", "width": "95", "height": "64", "margin": "0"])
        let rows = matrix(data)?.split(separator: "\n") ?? []
        XCTAssertEqual(rows.count, 64)
        XCTAssertEqual(rows.first?.count, 95)
        XCTAssertTrue((rows.first ?? "").allSatisfy { $0 == "0" || $0 == "1" })
    }

    /// Without a writer the tool still reports the matrix and no `uri`, which is why a card that
    /// binds `image_url` to `uri` stayed blank on a build that installed no sink.
    func testASymbolWithNoWriterReportsNoImage() async {
        let previous = CodeGenerateTool.imageSink
        CodeGenerateTool.imageSink = nil
        defer { CodeGenerateTool.imageSink = previous }
        let data = await generate(["content": "978020163361", "format": "EAN_13"])
        XCTAssertEqual(data?["image_written"] as? Bool, false)
        XCTAssertEqual(data?["uri"] as? String, "")
        XCTAssertNotNil(matrix(data))
    }

    /// The Z-report names `receipt/<id>/qr_0.png`, so the writer has to receive both.
    func testTheWriterReceivesSubdirAndFilename() async {
        let previous = CodeGenerateTool.imageSink
        var seen: (subdir: String?, filename: String?) = (nil, nil)
        CodeGenerateTool.imageSink = { tenantId, codeId, symbol, _, _, subdir, filename in
            seen = (subdir, filename)
            return CodeGenerateTool.PersistedImage(
                path: "/tmp/\(tenantId)/\(codeId).png",
                uri: "file:///tmp/\(tenantId)/\(codeId).png",
                width: symbol.width,
                height: symbol.height,
                bytes: 12,
                base64: nil
            )
        }
        defer { CodeGenerateTool.imageSink = previous }
        let data = await generate([
            "content": "978020163361",
            "format": "EAN_13",
            "subdir": "receipt/#RCP-10",
            "filename": "qr_0.png"
        ])
        XCTAssertEqual(data?["image_written"] as? Bool, true)
        XCTAssertEqual(seen.subdir, "receipt/#RCP-10")
        XCTAssertEqual(seen.filename, "qr_0.png")
        XCTAssertTrue((data?["uri"] as? String ?? "").hasPrefix("file://"))
    }
}

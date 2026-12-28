import XCTest
@testable import Engine
import Contract

/// Exercises the native tool suite: URL dispatch, schema resolution, output-variable mapping
/// and the aliasing rules that keep the suite byte-compatible with the Android engine.
final class NativeToolsSuiteTests: XCTestCase {

    override func setUp() {
        super.setUp()
        EngineState.shared.clear()
    }

    func testNormalizesKnownAliasesToCanonicalIds() {
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("scan-qr"), "scan")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("device.haptics@1"), "haptics")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("vision.scan_code@1"), "scan")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("network.transfer"), "net")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("vision.generate_code@1"), "code-generate")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("storage.files@1"), "files")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("fs"), "files")
        XCTAssertEqual(NativeToolsSuite.normalizeToolId("unknown-tool"), "unknown-tool")
    }

    func testEveryRegisteredSchemaIdIsUnique() {
        let ids = NativeToolsSuite.registeredSchemas.map(\.toolId)
        XCTAssertEqual(ids.count, Set(ids).count)
    }

    func testScanToolDecodesAndMapsOutputVariables() async {
        // The symbology is declared by the caller or decoded from pixels; a 13-digit payload is
        // not an EAN-13 by itself.
        let outcome = await NativeToolsSuite.execute(
            url: "tools://scan/scan",
            payload: .object([
                ("raw_value", .string("9780201633610")),
                ("format", .string("ean-13"))
            ]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.toolId, "scan")
        XCTAssertEqual(outcome.outputVariables["user.scanned_code"], .str("9780201633610"))
        XCTAssertEqual(outcome.outputVariables["user.scanned_format"], .str("EAN_13"))
        XCTAssertEqual(EngineState.shared.getVariable("user.scanned_code"), .str("9780201633610"))
    }

    func testScanWithoutDecoderOrDeclarationDoesNotInventAFormat() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://scan/scan",
            payload: .object([("raw_value", .string("9780201633610"))]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.scanned_format"], .str("UNKNOWN"))
    }

    func testScanFormatMismatchIsReportedAsFailure() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://scan/scan",
            payload: .object([
                ("raw_value", .string("9780201633610")),
                ("format", .string("ean13")),
                ("target_format", .string("qr"))
            ]),
            tenantId: "acme_pos"
        )
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.scan_status"], .str("FORMAT_MISMATCH"))
    }

    func testScanUsesTheLiveViewfinderWhenNoCodeIsSupplied() async {
        NativeToolsSuite.liveScanSink = { ScanResult(rawValue: "https://apex.test/w", format: "QR_CODE", type: "2D") }
        defer { NativeToolsSuite.liveScanSink = nil }

        let outcome = await NativeToolsSuite.execute(url: "tools://scan/scan", payload: .object([]), tenantId: "acme_pos")
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.scanned_code"], .str("https://apex.test/w"))
        XCTAssertEqual(outcome.outputVariables["user.scanned_format"], .str("QR_CODE"))
    }

    func testScanDecodesAnImageThroughTheHostSink() async {
        NativeToolsSuite.imageDecodeSink = { reference in
            reference.hasSuffix("label.png")
                ? ScanResult(rawValue: "4006381333931", format: "EAN_13", type: "1D")
                : nil
        }
        defer { NativeToolsSuite.imageDecodeSink = nil }

        let outcome = await NativeToolsSuite.execute(
            url: "tools://scan/scan",
            payload: .object([("image", .string("file:///media/label.png"))]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.scanned_format"], .str("EAN_13"))
    }

    func testScanWithNoCodeAndNoHostReportsNoInput() async {
        let outcome = await NativeToolsSuite.execute(url: "tools://scan/scan", payload: .object([]), tenantId: "acme_pos")
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.scan_status"], .str("NO_INPUT"))
    }

    func testOcrReadsTextThroughTheHostSink() async {
        NativeToolsSuite.textRecognitionSink = { reference, allowCamera, frames, _ in
            XCTAssertNil(reference)
            XCTAssertTrue(allowCamera)
            XCTAssertEqual(frames, 2)
            return OcrTextResult(text: "TOTAL 12.50", confidence: 0.94, blockCount: 2)
        }
        defer { NativeToolsSuite.textRecognitionSink = nil }

        let outcome = await NativeToolsSuite.execute(url: "tools://scan/ocr", payload: .object([]), tenantId: "acme_pos")
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.ocr_text"], .str("TOTAL 12.50"))
        XCTAssertEqual(outcome.outputVariables["user.ocr_block_count"], .intVal(2))
    }

    func testOcrWithoutAHostIsUnsupported() async {
        let outcome = await NativeToolsSuite.execute(url: "tools://scan/ocr", payload: .object([]), tenantId: "acme_pos")
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.scan_status"], .str("UNSUPPORTED"))
    }

    func testHapticsToolReportsSuccessWithMetadata() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://haptics/click",
            payload: .object([]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.haptics_status"], .str("SUCCESS"))
    }

    func testBeeperToolStatusReportsCapabilities() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://beeper/status",
            payload: .object([]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
    }

    func testVectorizeTextProducesEmbeddingAndSimilarityIsOne() async {
        let a = await NativeToolsSuite.execute(url: "tools://vectorize/text", payload: .object([("text", .string("hello world"))]), tenantId: "acme_pos")
        XCTAssertTrue(a.success)
        guard let vectorB64 = a.resultData["vector_b64"]?.stringOrNull else { return XCTFail("missing vector_b64") }
        XCTAssertEqual(a.resultData["dim"]?.longOrNull, 512)

        let similarity = await NativeToolsSuite.execute(
            url: "tools://vectorize/similarity",
            payload: .object([("a", .string(vectorB64)), ("b", .string(vectorB64))]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(similarity.success)
        let score = similarity.resultData["score"]?.doubleOrNull ?? similarity.resultData["score"]?.longOrNull.map(Double.init) ?? 0
        XCTAssertEqual(score, 1.0, accuracy: 0.0001)
    }

    func testCodeGenerateProducesMatrixAndMetadata() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://code-generate/generate",
            payload: .object([("content", .string("https://example.com/pay?id=42")), ("format", .string("qr"))]),
            tenantId: "acme_pos"
        )
        #if canImport(CoreImage)
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.resultData["format"]?.stringOrNull, "QR_CODE")
        XCTAssertEqual(outcome.resultData["kind"]?.stringOrNull, "2D")
        XCTAssertGreaterThan(outcome.resultData["matrix_rows"]?.longOrNull ?? 0, 0)
        #else
        // No platform symbol encoder: the tool must refuse rather than invent a matrix.
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.resultData["status"]?.stringOrNull, "UNSUPPORTED")
        #endif
    }

    func testCodeGenerateFormatAliasing() {
        XCTAssertEqual(CodeGenerateTool.resolveFormat("qr"), "QR_CODE")
        XCTAssertEqual(CodeGenerateTool.resolveFormat("DataMatrix"), "DATA_MATRIX")
        XCTAssertEqual(CodeGenerateTool.resolveFormat("ean13"), "EAN_13")
        XCTAssertEqual(CodeGenerateTool.kindOf("CODE_128"), "1D")
        XCTAssertEqual(CodeGenerateTool.kindOf("QR_CODE"), "2D")
    }

    func testCryptoDigestMatchesTheRfcVectorOrRefuses() async {
        let report = await NativeToolsSuite.execute(
            url: "tools://crypto/digest",
            payload: .object([
                ("data", .string("abc")),
                ("alg", .string("SHA-256")),
                ("output_encoding", .string("hex")),
            ]),
            tenantId: "acme_pos"
        )
        #if canImport(CryptoKit)
        XCTAssertTrue(report.success)
        XCTAssertEqual(
            report.resultData["hash"]?.stringOrNull,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
        #else
        // CryptoKit is Apple-only: the tool must say so instead of inventing a digest.
        XCTAssertFalse(report.success)
        XCTAssertTrue(report.summary.contains("CryptoKit"), "summary: \(report.summary)")
        #endif
    }

    func testCryptoAesGcmRoundTrip() async {
        #if canImport(CryptoKit)
        let key = await NativeToolsSuite.execute(
            url: "tools://crypto/generate_key",
            payload: .object([("alg", .string("AES-256")), ("output_encoding", .string("base64"))]),
            tenantId: "acme_pos"
        )
        guard let material = key.resultData["key"]?.stringOrNull else { return XCTFail("missing key") }
        let sealed = await NativeToolsSuite.execute(
            url: "tools://crypto/encrypt",
            payload: .object([
                ("alg", .string("AES-GCM")), ("key", .string(material)),
                ("key_encoding", .string("base64")), ("data", .string("handoff")),
                ("output_encoding", .string("base64")),
            ]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(sealed.success)
        guard let ciphertext = sealed.resultData["ciphertext"]?.stringOrNull,
              let iv = sealed.resultData["iv"]?.stringOrNull else { return XCTFail("missing envelope") }
        let opened = await NativeToolsSuite.execute(
            url: "tools://crypto/decrypt",
            payload: .object([
                ("alg", .string("AES-GCM")), ("key", .string(material)),
                ("key_encoding", .string("base64")), ("iv", .string(iv)),
                ("data", .string(ciphertext)), ("encoding", .string("base64")),
            ]),
            tenantId: "acme_pos"
        )
        XCTAssertEqual(opened.resultData["plaintext"]?.stringOrNull, "handoff")
        #endif
    }

    func testPrinterEscPosPayloadContainsInitAndCut() {
        let payload = PrintTool.buildEscPos(ToolArgs(["text": "Hello", "cut": "true", "align": "center"]))
        XCTAssertEqual(Array(payload.prefix(2)), [0x1B, 0x40])
        XCTAssertEqual(Array(payload.suffix(3)), [0x1D, 0x56, 0x00])
    }

    func testDivActionRouterBindsResultVariables() async {
        let router = DivActionRouter(registry: TerminalApp.registry)
        var captured: [String: String] = [:]
        let ctx = ToolContext(workspaceId: "acme_pos") { name, value in captured[name] = value }
        let result = await router.handle(
            raw: "div-action://terminal.tool.invoke?tool=device.haptics%401&result_var=user.scan",
            provenanceType: .publisher,
            ctx: ctx
        )
        XCTAssertNotNil(result)
        // ResultBinder publishes the tool's `state` (falling back to "ok") plus per-field vars.
        XCTAssertEqual(captured["user.scan"], "ok")
        XCTAssertEqual(captured["user.scan_status"], "SUCCESS")
    }

    func testProvenanceGateBlocksUnknownPublisherCapability() {
        let checker = ProvenanceChecker()
        XCTAssertTrue(checker.allows(.agency, "anything@1"))
        XCTAssertTrue(checker.allows(.publisher, "device.haptics@1"))
        XCTAssertFalse(checker.allows(.publisher, "not.allowlisted@1"))
    }

    func testTerminalRegistryManifestCoversCanonicalCapabilities() {
        let manifest = TerminalApp.registry.manifest()
        XCTAssertTrue(manifest.has("hardware.haptics@1"))
        XCTAssertTrue(manifest.has("vision.scan_code@1"))
        XCTAssertTrue(manifest.has("network.transfer@1"))
        XCTAssertTrue(manifest.has("vectorize"))
        XCTAssertTrue(manifest.has("storage.files@1"))
    }

    func testFilesToolRoundTripsBytesInsideItsSandbox() async throws {
        let root = NSTemporaryDirectory() + "files-tool-test-" + UUID().uuidString
        defer { try? FileManager.default.removeItem(atPath: root) }
        let tool = FilesTool(rootOverride: root)

        let written = await tool.invoke(
            args: ToolArgs(["op": "write", "path": "notes/hello.txt", "content": "hello"]),
            ctx: ToolContext(workspaceId: "tenant_a")
        )
        guard case let .success(writeData) = written else {
            return XCTFail("write failed: \(written)")
        }
        XCTAssertEqual(writeData["status"] as? String, "SUCCESS")

        let read = await tool.invoke(
            args: ToolArgs(["op": "read", "path": "notes/hello.txt"]),
            ctx: ToolContext(workspaceId: "tenant_a")
        )
        guard case let .success(readData) = read else {
            return XCTFail("read failed: \(read)")
        }
        XCTAssertEqual(readData["content"] as? String, "hello")

        // Another tenant resolves the same relative path to its own sandbox.
        let otherTenant = await tool.invoke(
            args: ToolArgs(["op": "exists", "path": "notes/hello.txt"]),
            ctx: ToolContext(workspaceId: "tenant_b")
        )
        guard case let .success(otherData) = otherTenant else {
            return XCTFail("exists failed: \(otherTenant)")
        }
        XCTAssertEqual(otherData["exists"] as? Bool, false)
    }

    func testFilesToolRejectsPathTraversal() async {
        let root = NSTemporaryDirectory() + "files-tool-escape-" + UUID().uuidString
        defer { try? FileManager.default.removeItem(atPath: root) }
        let tool = FilesTool(rootOverride: root)

        let escaped = await tool.invoke(
            args: ToolArgs(["op": "write", "path": "../../etc/passwd", "content": "x"]),
            ctx: ToolContext(workspaceId: "tenant_a")
        )
        guard case let .failed(_, message) = escaped else {
            return XCTFail("traversal should be rejected, got \(escaped)")
        }
        XCTAssertTrue(message.contains("escapes"), "unexpected message: \(message)")
    }
}

/// The image pipeline must never claim a result it did not produce.
final class ImageManipulationToolTests: XCTestCase {

    override func tearDown() {
        ImageManipulationTool.sink = nil
        super.tearDown()
    }

    func testWithoutAHostTheToolRefusesInsteadOfInventingAUri() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://image-manipulation/resize",
            payload: .object([("uri", .string("file:///media/in.png")), ("width", .string("320"))]),
            tenantId: "acme_pos"
        )
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.image_processing_status"], .str("UNSUPPORTED"))
        XCTAssertNil(outcome.outputVariables["user.processed_image_uri"])
    }

    func testWithAHostTheToolReportsTheRealFile() async {
        ImageManipulationTool.sink = { request in
            XCTAssertEqual(request.steps.first?["op"], "resize")
            XCTAssertEqual(request.steps.first?["width"], "320")
            return ImageManipulationResult(
                uri: "file:///data/workspaces/acme_pos/media/proc_abc.png",
                imageId: "proc_abc",
                width: 320,
                height: 240,
                sizeBytes: 4096,
                mimeType: "image/png",
                operationsApplied: ["resize"]
            )
        }
        let outcome = await NativeToolsSuite.execute(
            url: "tools://image-manipulation/resize",
            payload: .object([("uri", .string("file:///media/in.png")), ("width", .string("320"))]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.processed_image_uri"], .str("file:///data/workspaces/acme_pos/media/proc_abc.png"))
        XCTAssertEqual(outcome.outputVariables["user.image_processing_status"], .str("SUCCESS"))
    }

    func testAPipelineArrayBecomesOrderedSteps() {
        let steps = ImageManipulationTool.steps(from: ToolArgs([
            "uri": "file:///media/in.png",
            "pipeline": "[{\"op\":\"resize\",\"width\":100},{\"op\":\"grayscale\"}]"
        ]))
        XCTAssertEqual(steps.count, 2)
        XCTAssertEqual(steps[0]["op"], "resize")
        XCTAssertEqual(steps[0]["width"], "100")
        XCTAssertEqual(steps[1]["op"], "grayscale")
    }

    func testAPipelineFailureIsReportedVerbatim() async {
        ImageManipulationTool.sink = { _ in throw ImageManipulationError("Source is not a decodable image") }
        let outcome = await NativeToolsSuite.execute(
            url: "tools://image-manipulation/grayscale",
            payload: .object([("uri", .string("not-an-image"))]),
            tenantId: "acme_pos"
        )
        XCTAssertFalse(outcome.success)
        XCTAssertEqual(outcome.outputVariables["user.image_processing_status"], .str("FAILED"))
    }
}

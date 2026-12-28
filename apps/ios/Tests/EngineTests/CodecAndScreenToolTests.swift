import XCTest
@testable import Engine
import Contract

/// The tools the acme-pos cards call that had no iOS implementation: the codec family, the
/// screen capability and symbol generation. Each test pins the cross-platform contract
/// (`packages/pos-ui/src/android-runtime/codec.ts`, Android `CodecTool`/`CodeGeneratorEngine`)
/// rather than this implementation, so a drifting result key fails here.
final class CodecAndScreenToolTests: XCTestCase {

    private func invoke(_ tool: ToolHandler, _ args: [String: String]) async -> ToolResult {
        await tool.invoke(args: ToolArgs(args), ctx: ToolContext(workspaceId: "acme_pos"))
    }

    private func data(_ result: ToolResult) -> [String: AnyHashable]? {
        if case let .success(map) = result { return map }
        return nil
    }

    // MARK: - Codec

    func testBase45MatchesTheRFC9285Example() async throws {
        let encoded = await invoke(CodecTool(), ["op": "base45", "action": "encode", "text": "Hello!!"])
        XCTAssertEqual(data(encoded)?["text"] as? String, "%69 VD92EX0")

        let decoded = await invoke(CodecTool(), ["op": "base45", "action": "decode", "text": "%69 VD92EX0"])
        XCTAssertEqual(data(decoded)?["text"] as? String, "Hello!!")
        XCTAssertEqual(data(decoded)?["length"] as? Int64, 7)
    }

    func testBase64RoundTripAndUrlSafeAlphabet() async {
        let encoded = await invoke(CodecTool(), ["op": "base64", "text": "a?b>c"])
        XCTAssertEqual(data(encoded)?["text"] as? String, "YT9iPmM=")

        let urlSafe = await invoke(CodecTool(), ["op": "base64", "url_safe": "true", "text": "a?b>c"])
        XCTAssertEqual(data(urlSafe)?["text"] as? String, "YT9iPmM")

        let decoded = await invoke(CodecTool(), ["op": "base64", "action": "decode", "url_safe": "true", "text": "YT9iPmM"])
        XCTAssertEqual(data(decoded)?["text"] as? String, "a?b>c")

        let broken = await invoke(CodecTool(), ["op": "base64", "action": "decode", "text": "!!!!"])
        guard case .failed = broken else { return XCTFail("invalid base64 must fail") }
    }

    func testJsonValidateReportsKindAndRejectsMalformedText() async {
        let object = await invoke(CodecTool(), ["op": "json/validate", "json": "{\"order_id\":\"42\"}"])
        XCTAssertEqual(data(object)?["valid"] as? Bool, true)
        XCTAssertEqual(data(object)?["kind"] as? String, "object")

        let array = await invoke(CodecTool(), ["op": "json/validate", "json": "[1,2]"])
        XCTAssertEqual(data(array)?["kind"] as? String, "array")

        let scalar = await invoke(CodecTool(), ["op": "json/validate", "json": "7"])
        XCTAssertEqual(data(scalar)?["kind"] as? String, "scalar")

        let invalid = await invoke(CodecTool(), ["op": "json/validate", "json": "{\"a\":}"])
        XCTAssertEqual(data(invalid)?["status"] as? String, "INVALID")
        XCTAssertEqual(data(invalid)?["valid"] as? Bool, false)
    }

    func testJsonExtractReportsValuesAndMissingPaths() async {
        let result = await invoke(CodecTool(), [
            "op": "json/extract",
            "json": "{\"order\":{\"id\":\"42\",\"lines\":[{\"sku\":\"A1\"}]}}",
            "paths": "[\"order.id\",\"order.lines.0.sku\",\"order.missing\"]",
            "subtree_path": "order",
        ])
        XCTAssertEqual(data(result)?["values"] as? String, "[\"42\",\"A1\",\"\"]")
        XCTAssertEqual(data(result)?["count"] as? Int64, 3)
        XCTAssertEqual(data(result)?["missing"] as? String, "[\"order.missing\"]")
        XCTAssertEqual(data(result)?["subtree_json"] as? String, "{\"id\":\"42\",\"lines\":[{\"sku\":\"A1\"}]}")
    }

    func testJsonStringifyBuildsAnOrderedObjectFromKeysAndValues() async {
        let result = await invoke(CodecTool(), [
            "op": "json/stringify",
            "keys": "[\"b\",\"a\",\"c\"]",
            "values": "[\"2\",\"1\"]",
        ])
        XCTAssertEqual(data(result)?["json"] as? String, "{\"b\":\"2\",\"a\":\"1\",\"c\":null}")
        XCTAssertEqual(data(result)?["length"] as? Int64, 26)
    }

    func testChunkAndAssembleRoundTripCarriesTheChecksum() async throws {
        let payload = "{\"order_id\":\"42\",\"note\":\"hello\"}"
        let chunked = await invoke(CodecTool(), [
            "op": "json/chunk", "json": payload, "encoding": "base45", "max_bytes": "80", "max_chunks": "32",
        ])
        guard let chunks = data(chunked)?["chunks"] as? String else {
            return XCTFail("chunking must return a JSON-encoded chunk list")
        }
        guard let count = data(chunked)?["count"] as? Int64, count >= 1 else { return XCTFail("chunking must count its chunks") }
        let transferId = data(chunked)?["transfer_id"] as? String
        let checksum = data(chunked)?["checksum"] as? String
        XCTAssertEqual(checksum?.count, 12)
        XCTAssertTrue(chunks.contains("C1|\(transferId ?? "")|00|\(String(format: "%02d", count))|"))

        let assembled = await invoke(CodecTool(), ["op": "json/assemble", "chunks": chunks, "encoding": "base45"])
        XCTAssertEqual(data(assembled)?["status"] as? String, "COMPLETE")
        XCTAssertEqual(data(assembled)?["checksum_ok"] as? Bool, true)
        XCTAssertEqual(data(assembled)?["json"] as? String, payload)
    }

    func testAssembleReportsPartialAndChecksumMismatch() async {
        let chunked = await invoke(CodecTool(), [
            "op": "json/chunk", "json": "{\"a\":1}", "encoding": "base64", "max_bytes": "64", "max_chunks": "32",
        ])
        guard let chunksText = data(chunked)?["chunks"] as? String,
              let chunks = JsonValue.parse(chunksText)?.arrayValue,
              let first = chunks.first?.stringOrNull
        else { return XCTFail("chunking must produce at least one chunk") }
        XCTAssertEqual(chunks.count, 1)

        let partial = await invoke(CodecTool(), [
            "op": "json/assemble", "encoding": "base64", "chunks": "[]",
        ])
        guard case .failed = partial else { return XCTFail("an empty chunk list must fail") }

        // A well-formed envelope whose payload does not match the declared checksum.
        let tampered = first.replacingOccurrences(of: "|00|01|", with: "|00|01|") + "////"
        let mismatch = await invoke(CodecTool(), [
            "op": "json/assemble", "encoding": "base64", "chunks": "[\"\(tampered)\"]",
        ])
        XCTAssertEqual(data(mismatch)?["status"] as? String, "FAILED")
        XCTAssertEqual(data(mismatch)?["checksum_ok"] as? Bool, false)
    }

    func testCodecToolIsReachableThroughTheToolsUrl() async {
        let outcome = await NativeToolsSuite.execute(
            url: "tools://codec/json/validate",
            payload: .object([("json", .string("{\"order_id\":\"42\",\"lines\":[]}"))]),
            tenantId: "acme_pos"
        )
        XCTAssertTrue(outcome.success)
        XCTAssertEqual(outcome.resultData["valid"]?.boolOrNull, true)
    }

    // MARK: - Screen

    func testKeepAwakeAndStatusWorkWithoutAHost() async {
        let enabled = await invoke(ScreenTool(), ["op": "enable", "level": "screen", "timeout_ms": "0"])
        XCTAssertEqual(data(enabled)?["status"] as? String, "ENABLED")
        XCTAssertEqual(data(enabled)?["enabled"] as? Bool, true)

        let status = await invoke(ScreenTool(), ["op": "status"])
        XCTAssertEqual(data(status)?["enabled"] as? Bool, true)
        XCTAssertEqual(data(status)?["screenshot_supported"] as? Bool, false)
        XCTAssertEqual(data(status)?["recording_supported"] as? Bool, false)

        let disabled = await invoke(ScreenTool(), ["op": "disable"])
        XCTAssertEqual(data(disabled)?["status"] as? String, "DISABLED")
        XCTAssertEqual(data(disabled)?["enabled"] as? Bool, false)
    }

    func testScreenshotAndRecordingRefuseWithoutAHost() async {
        let shot = await invoke(ScreenTool(), ["op": "screenshot"])
        guard case .unsupported = shot else { return XCTFail("no capture host must refuse, not invent a file") }

        let start = await invoke(ScreenTool(), ["op": "start-recording"])
        guard case .unsupported = start else { return XCTFail("no recorder must refuse") }

        let idle = await invoke(ScreenTool(), ["op": "stop-recording"])
        XCTAssertEqual(data(idle)?["status"] as? String, "IDLE")
    }

    func testScreenSinkWritesARealCapture() async {
        ScreenTool.screenshotSink = { tenantId, format, _ in
            XCTAssertEqual(tenantId, "acme_pos")
            XCTAssertEqual(format, "png")
            return ScreenTool.Screenshot(
                path: "/tmp/ws/media/screen.png",
                uri: "file:///tmp/ws/media/screen.png",
                width: 430, height: 932, bytes: 4096, imageId: "img_1"
            )
        }
        defer { ScreenTool.screenshotSink = nil }

        let shot = await invoke(ScreenTool(), ["op": "screenshot"])
        XCTAssertEqual(data(shot)?["status"] as? String, "CAPTURED")
        XCTAssertEqual(data(shot)?["uri"] as? String, "file:///tmp/ws/media/screen.png")
        XCTAssertEqual(data(shot)?["width"] as? Int64, 430)
        XCTAssertEqual(data(shot)?["bytes"] as? Int64, 4096)
    }

    // MARK: - Embedding

    func testEmbeddingCapabilityIsRegisteredAlongsideVectorize() {
        let registry = TerminalApp.registry
        XCTAssertTrue(registry.has("embedding"))
        XCTAssertTrue(registry.has("vectorize"))
        XCTAssertTrue(registry.has("data.codec@1"))
        XCTAssertTrue(registry.has("device.screen@1"))
        XCTAssertTrue(registry.has("codec"))
        XCTAssertTrue(registry.has("screen"))
        XCTAssertTrue(registry.has("screen-capture"))
    }

    func testTextEmbeddingNamesItsRealModel() async {
        let result = await invoke(EmbeddingTool(), ["op": "text", "text": "invoice 42"])
        XCTAssertEqual(data(result)?["dim"] as? Int64, 512)
        XCTAssertEqual(data(result)?["model"] as? String, "Hashed lexical fallback (512-d FNV-1a)")
    }

    func testImageEmbeddingRefusesInsteadOfHashingAUrl() async {
        let result = await invoke(EmbeddingTool(), ["op": "image", "uri": "file:///tmp/a.jpg"])
        guard case .unsupported = result else { return XCTFail("no vision model must refuse") }
    }

    func testTextSimilarityScoresIdenticalTextAsOne() async {
        let result = await invoke(EmbeddingTool(), ["op": "text_similarity", "a": "receipt 12", "b": "receipt 12"])
        XCTAssertEqual((data(result)?["score"] as? Double) ?? 0, 1.0, accuracy: 0.0001)
    }
}

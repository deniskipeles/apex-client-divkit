import Foundation
import Contract

/// Unified tool suite mirroring Android `engine.tools.NativeToolsSuite`.
///
/// Holds the registered tool schemas (toolId, operations, default options and output
/// mappings) and dispatches `tools://<tool>/<op>` URLs to the underlying capability handlers,
/// then maps result fields onto `user.*` DivKit variables.
public enum NativeToolsSuite {

    public struct ToolSchema: Sendable {
        public let toolId: String
        public let displayName: String
        public let description: String
        public let supportedOperations: [String]
        public let defaultOptions: [String: String]
        public let defaultOutputMapping: [String: String]
    }

    public struct ToolExecutionOutcome: Sendable {
        public let success: Bool
        public let toolId: String
        public let operation: String
        public let summary: String
        public let latencyMs: Int64
        public let resultData: JsonValue
        public let outputVariables: [String: DivVariableValue]
    }

    public static let registeredSchemas: [ToolSchema] = [
        ToolSchema(
            toolId: "scan",
            displayName: "Unified Optical Scanner (1D Barcode & 2D QR)",
            description: "Generic optical decoder for 1D linear barcodes and 2D matrix symbologies.",
            supportedOperations: ["scan", "continuous_scan", "simulate", "parse", "ocr"],
            defaultOptions: ["target_format": "both", "beep": "true", "haptics": "true", "camera_facing": "back"],
            defaultOutputMapping: [
                "raw_value": "user.scanned_code", "format": "user.scanned_format", "type": "user.scanned_type",
                "status": "user.scan_status", "timestamp": "user.scan_timestamp", "text": "user.ocr_text",
                "confidence": "user.ocr_confidence", "block_count": "user.ocr_block_count"
            ]
        ),
        ToolSchema(
            toolId: "haptics",
            displayName: "Universal Haptics & Vibration Engine",
            description: "Unopinionated tactile feedback actuator.",
            supportedOperations: ["perform", "vibrate", "click", "heavy", "tick", "success", "warning", "error", "stop", "status"],
            defaultOptions: ["pattern": "click", "duration_ms": "20", "amplitude": "180"],
            defaultOutputMapping: ["status": "user.haptics_status", "pattern": "user.haptics_pattern"]
        ),
        ToolSchema(
            toolId: "beeper",
            displayName: "Universal Audio Tone Synthesizer",
            description: "Unopinionated PCM frequency synthesizer.",
            supportedOperations: ["tone", "play", "beep", "chime", "stop", "status"],
            defaultOptions: ["frequency_hz": "1600", "duration_ms": "80", "waveform": "sine", "volume": "0.85"],
            defaultOutputMapping: ["status": "user.beeper_status", "frequency_hz": "user.beeper_frequency"]
        ),
        ToolSchema(
            toolId: "camera",
            displayName: "Hardware Camera Bridge",
            description: "Camera frame capture and torch controller.",
            supportedOperations: ["capture", "torch_toggle", "get_status"],
            defaultOptions: ["facing": "back", "resolution": "1080p"],
            defaultOutputMapping: ["capture_uri": "user.camera_capture_uri"]
        ),
        ToolSchema(
            toolId: "image-manipulation",
            displayName: "Universal Image Manipulation",
            description: "On-device image processing: smoothing, colour, threshold and geometry.",
            supportedOperations: ["process", "smooth", "adjust_color", "crop", "resize", "threshold"],
            defaultOptions: ["op": "process", "encoding": "uri"],
            defaultOutputMapping: ["uri": "user.processed_image_uri", "status": "user.image_processing_status"]
        ),
        ToolSchema(
            toolId: "embedding",
            displayName: "Text & Image Vector Embedding",
            description: "Vectorizes text, images, or OCR text into L2-normalized embeddings.",
            supportedOperations: ["text", "image", "image_text", "text_similarity", "similarity"],
            defaultOptions: ["normalize": "true", "include_ocr_text": "true"],
            defaultOutputMapping: [
                "vector_b64": "user.vector_b64", "dim": "user.vector_dim", "source_type": "user.vector_source",
                "ocr_text": "user.ocr_text", "score": "user.vector_similarity"
            ]
        ),
        ToolSchema(
            toolId: "clipboard",
            displayName: "System Clipboard Controller",
            description: "Read and write strings to device clipboard.",
            supportedOperations: ["copy", "paste", "clear"],
            defaultOptions: ["op": "copy"],
            defaultOutputMapping: ["text": "user.clipboard_content"]
        ),
        ToolSchema(
            toolId: "biometrics",
            displayName: "OS Biometric Authentication",
            description: "Biometric prompt gate for sensitive actions.",
            supportedOperations: ["authenticate"],
            defaultOptions: ["prompt": "Authentication Required"],
            defaultOutputMapping: ["authenticated": "user.biometric_authenticated"]
        ),
        ToolSchema(
            toolId: "crypto",
            displayName: "Web Crypto Primitives",
            description: "Stateless Web Crypto API: digest, HMAC, HKDF, PBKDF2, AES-GCM, signatures, X25519 key agreement, key generation and random bytes. No key, session or counter is stored by the engine.",
            supportedOperations: CryptoOps.operations,
            defaultOptions: [:],
            defaultOutputMapping: [
                "status": "user.crypto_status", "alg": "user.crypto_alg", "hash": "user.crypto_hash",
                "mac": "user.crypto_mac", "key": "user.crypto_key", "public_key": "user.crypto_public_key",
                "signature": "user.crypto_signature", "valid": "user.crypto_valid",
                "bits": "user.crypto_bits", "ciphertext": "user.crypto_ciphertext", "iv": "user.crypto_iv",
                "plaintext": "user.crypto_plaintext", "bytes": "user.crypto_bytes"
            ]
        ),
        ToolSchema(
            toolId: "MobileNetV4-small",
            displayName: "MobileNetV4 Image Classifier",
            description: "On-device INT8 image classification and SKU recognition.",
            supportedOperations: ["classify", "detect", "predict"],
            defaultOptions: ["top_k": "3", "min_confidence": "0.40"],
            defaultOutputMapping: [
                "prediction_label": "user.ai_prediction_label", "prediction_sku": "user.ai_prediction_sku",
                "confidence": "user.ai_confidence"
            ]
        ),
        ToolSchema(
            toolId: "push",
            displayName: "Background Alerts & Push Notifications",
            description: "Dispatches background push alerts to a named notification channel.",
            supportedOperations: ["send_alert", "notify", "send"],
            defaultOptions: ["channel": "orders_dispatch", "priority": "high"],
            defaultOutputMapping: ["notification_id": "user.push_notification_id", "status": "user.push_status"]
        ),
        ToolSchema(
            toolId: "offline-cache",
            displayName: "Offline Page & Schema Cache",
            description: "Caches SDUI pages and schemas for offline resilience.",
            supportedOperations: ["cache", "get_stats", "clear"],
            defaultOptions: ["op": "get_stats"],
            defaultOutputMapping: ["status": "user.offline_cache_status", "cached_pages": "user.offline_cached_pages"]
        ),
        ToolSchema(
            toolId: "realtime-ws",
            displayName: "Realtime WebSocket / SSE Engine",
            description: "Opens and manages realtime WSS/SSE channels.",
            supportedOperations: ["connect", "disconnect", "send", "subscribe"],
            defaultOptions: ["channel": "kitchen_stream"],
            defaultOutputMapping: ["connection_state": "user.realtime_connection_state", "channel": "user.realtime_channel"]
        ),
        ToolSchema(
            toolId: "net",
            displayName: "Network Transfer & LAN Hub",
            description: "Generic networking: HTTP requests, downloads/uploads, and an embedded LAN transfer hub.",
            supportedOperations: ["request", "get", "post", "download", "upload", "serve", "stop", "status", "share", "list", "unshare"],
            defaultOptions: ["timeout_ms": "30000"],
            defaultOutputMapping: [
                "status": "user.net_status", "http_status": "user.net_http_status",
                "bytes": "user.net_bytes", "port": "user.net_hub_port"
            ]
        ),
        ToolSchema(
            toolId: "print",
            displayName: "Bluetooth Printer / POS Bridge",
            description: "Scans for Bluetooth thermal printers, connects over RFCOMM SPP, and prints ESC/POS receipts.",
            supportedOperations: ["scan", "pair", "connect", "disconnect", "print", "status"],
            defaultOptions: ["align": "left", "feed_lines": "3", "width": "32"],
            defaultOutputMapping: ["status": "user.print_status", "count": "user.print_device_count", "bytes": "user.print_bytes"]
        ),
        ToolSchema(
            toolId: "code-generate",
            displayName: "Barcode & QR Code Generator",
            description: "Encodes content into a 1D barcode or 2D matrix symbology and renders it.",
            supportedOperations: ["generate", "qr", "barcode", "render"],
            defaultOptions: ["format": "qr", "width": "512", "height": "512", "margin": "4", "ec_level": "M", "encoding": "uri"],
            defaultOutputMapping: [
                "status": "user.code_status", "uri": "user.code_image_uri", "content": "user.code_content",
                "format": "user.code_format", "kind": "user.code_kind", "code_id": "user.code_id", "matrix": "user.code_matrix"
            ]
        ),
        ToolSchema(
            toolId: "keep-awake",
            displayName: "Keep-Awake / Screen Wake-Lock Controller",
            description: "Holds the terminal awake (screen on / wake-lock) while a long-running task is in flight, with optional timeout and wake level.",
            supportedOperations: ["enable", "disable", "toggle", "status"],
            defaultOptions: ["level": "screen", "timeout_ms": "0"],
            defaultOutputMapping: [
                "status": "user.keep_awake_status", "enabled": "user.keep_awake_enabled"
            ]
        ),
        ToolSchema(
            toolId: "codec",
            displayName: "Generic Codec (Base64 / Base45 / JSON)",
            description: "Unopinionated text codec: Base64, Base45, and JSON validate/extract/stringify/chunk/assemble. Chunk envelopes are generic and enforce caller-supplied byte and chunk limits.",
            supportedOperations: ["base64", "base45", "json/validate", "json/extract", "json/stringify", "json/chunk", "json/assemble"],
            defaultOptions: ["op": "base64", "encoding": "base45"],
            defaultOutputMapping: [
                "status": "user.codec_status", "text": "user.codec_text", "encoding": "user.codec_encoding",
                "length": "user.codec_length", "valid": "user.codec_valid", "error": "user.codec_error",
                "values": "user.codec_values", "count": "user.codec_count", "missing": "user.codec_missing",
                "json": "user.codec_json", "subtree_json": "user.codec_subtree_json",
                "chunks": "user.codec_chunks", "transfer_id": "user.codec_transfer_id",
                "checksum": "user.codec_checksum", "checksum_ok": "user.codec_checksum_ok",
                "raw_bytes": "user.codec_raw_bytes"
            ]
        ),
        ToolSchema(
            toolId: "screen",
            displayName: "Screen Keep-Awake, Screenshot & Recording",
            description: "Holds the display awake, captures the terminal screen to workspace media, and reports screen recording state.",
            supportedOperations: [
                "keep-awake", "enable", "disable", "toggle", "screenshot", "recording", "start-recording",
                "stop-recording", "status"
            ],
            defaultOptions: ["level": "screen", "timeout_ms": "0", "format": "png"],
            defaultOutputMapping: [
                "status": "user.screen_status", "enabled": "user.screen_awake", "recording": "user.screen_recording",
                "uri": "user.screen_uri", "width": "user.screen_width", "height": "user.screen_height",
                "bytes": "user.screen_bytes", "screenshot_supported": "user.screen_screenshot_supported",
                "recording_supported": "user.screen_recording_supported"
            ]
        ),
        ToolSchema(
            toolId: "files",
            displayName: "Workspace File Store",
            description: "Tenant-scoped file storage for bytes of any kind: list, stat, read, write, copy, move, delete, mkdir. Paths are workspace-relative and sandboxed; content is never parsed or rewritten.",
            supportedOperations: [
                "list", "info", "read", "write", "append", "copy", "move", "delete", "mkdir", "exists", "uri"
            ],
            defaultOptions: ["op": "list", "path": "."],
            defaultOutputMapping: [
                "uri": "user.files_last_uri", "path": "user.files_last_path", "status": "user.files_status"
            ]
        )
    ]

    /// Statuses that mean the operation did not do what was asked. Mirrors the Android
    /// `NativeToolsSuite.FAILURE_STATUSES` denylist, because tool statuses are domain-specific:
    /// a successful `haptics/stop` reports `CANCELLED`, and a `crypto/verify` that does not
    /// match reports `INVALID`.
    private static let failureStatuses: Set<String> = [
        "FAILED", "UNSUPPORTED", "NO_INPUT", "NO_CODE_FOUND", "FORMAT_MISMATCH",
        "DENIED", "BLUETOOTH_OFF", "NO_DEVICE", "ERROR", "MISMATCH", "KEY_CHANGED", "INVALID",
    ]

    private struct InternalToolResult {
        let summary: String
        let dataMap: [String: Any]
        let resultJson: JsonValue
    }

    // Stateful handlers shared across invocations so serve→share→list and connect→print stay coherent.
    private static let netTool = NetTool()
    private static let printTool = PrintTool()

    /// Installed by the iOS host to open a real viewfinder and decode the first symbology the
    /// user points at. Nil in tests and on a host without a camera, where a scan must come from
    /// an image or an explicit payload — never from a guess.
    public nonisolated(unsafe) static var liveScanSink: (() async -> ScanResult?)?

    /// Decodes a symbology from a still image (`file://`, a path, a data URL or raw base64).
    public nonisolated(unsafe) static var imageDecodeSink: ((_ reference: String) async -> ScanResult?)?

    /// Reads text from a still image or from the live camera stream. `frames` and `similarity`
    /// are the consensus window, so a single blurred frame cannot report a line.
    public nonisolated(unsafe) static var textRecognitionSink:
        ((_ reference: String?, _ allowCamera: Bool, _ frames: Int, _ similarity: Double) async -> OcrTextResult?)?

    /// Asks the user for an image (camera or library) and returns a reference the tools can
    /// decode. Vision tools run without a view controller, so the host owns the picker.
    public nonisolated(unsafe) static var imageSourceSink: ((_ allowCamera: Bool) async -> String?)?

    public static func execute(url: String, payload: JsonValue, tenantId: String = "default") async -> ToolExecutionOutcome {
        let startTime = ToolSupport.nowMs()
        let path = url.hasPrefix("tools://") ? String(url.dropFirst("tools://".count))
            : (url.hasPrefix("tool://") ? String(url.dropFirst("tool://".count)) : url)
        // `tools://<tool>/<op>?a=b&out=<variable>`: split the query before the tool/operation
        // split, then fold it into the flat options. Reading it after the split sent `image/source`
        // to the scanner and dropped every URL argument.
        let pathOnly = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? path
        let query = path.contains("?") ? String(path.drop(while: { $0 != "?" }).dropFirst()) : ""
        let toolRaw = String(pathOnly.prefix(while: { $0 != "/" }))
        let afterSlash = pathOnly.contains("/") ? String(pathOnly.drop(while: { $0 != "/" }).dropFirst()) : "default"
        let operation = afterSlash

        let toolId = normalizeToolId(toolRaw)
        let schema = registeredSchemas.first { $0.toolId.caseInsensitiveCompare(toolId) == .orderedSame }
            ?? registeredSchemas.first { $0.toolId == "scan" }!

        let ocrAlias = ["ocr", "read-text", "text-recognition"].contains(toolRaw.trimmingCharacters(in: .whitespaces).lowercased())
        let effectiveOperation = ocrAlias ? "ocr" : operation

        var options = schema.defaultOptions
        for (k, v) in parseQuery(query) { options[k] = v }
        if let optObj = payload["options"]?.objectPairs {
            // `payload.options` wins over the query string, like `EngineRouter` on Android.
            for (k, v) in optObj { options[k] = v.contentOrNull ?? v.serialized }
        }
        var outputMapping = schema.defaultOutputMapping
        if let outObj = payload["output"]?.objectPairs {
            for (k, v) in outObj { if let s = v.contentOrNull { outputMapping[k] = s } }
        }

        let outcome: InternalToolResult
        switch toolId.lowercased() {
        case "scan", "scanner", "vision.scan_code@1", "vision.scan_code", "scan-barcode", "scan-qr":
            outcome = await executeScan(operation: effectiveOperation, options: options, payload: payload)
        case "haptics", "device.haptics", "device.haptics@1":
            outcome = await executeHaptics(operation: operation, options: options, payload: payload)
        case "beeper", "device.beeper", "device.beeper@1":
            outcome = await executeBeeper(operation: operation, options: options, payload: payload)
        case "camera":
            outcome = await executeCamera(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "vectorize", "embedding":
            outcome = await executeVectorize(
                operation: operation,
                payload: payload,
                capability: toolId.lowercased() == "embedding" ? "embedding" : "vectorize"
            )
        case "image-manipulation", "image-process", "image-filter", "vision.image_manipulation@1":
            outcome = await executeImageManipulation(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "clipboard":
            outcome = await executeClipboard(options: options, payload: payload)
        case "biometrics":
            outcome = await executeBiometrics(options: options, payload: payload)
        case "crypto", "webcrypto":
            outcome = await executeCrypto(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "mobilenetv4-small", "mobilenetv4":
            outcome = executeMobileNetV4(options: options, payload: payload, tenantId: tenantId)
        case "push":
            outcome = await executePush(operation: operation, options: options, payload: payload)
        case "offline-cache":
            outcome = await executeOfflineCache(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "realtime-ws":
            outcome = await executeRealtimeWs(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "net":
            outcome = await executeNet(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "print":
            outcome = await executePrint(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "code-generate":
            outcome = await executeCodeGenerate(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "codec":
            outcome = await executeCodec(operation: operation, options: options, payload: payload)
        case "screen":
            outcome = await executeScreen(operation: operation, options: options, payload: payload, tenantId: tenantId)
        case "keep-awake":
            outcome = await executeKeepAwake(operation: operation, options: options, payload: payload)
        case "files":
            outcome = await executeFiles(operation: operation, options: options, payload: payload, tenantId: tenantId)
        default:
            outcome = executeGenericFallback(toolId: toolId, operation: operation, payload: payload)
        }

        let totalLatency = max(ToolSupport.nowMs() - startTime, 1)
        var finalVariables: [String: DivVariableValue] = [:]

        for (toolField, stateVarName) in outputMapping {
            guard let value = outcome.dataMap[toolField] else { continue }
            guard WorkspaceVariableScope.isValid(stateVarName) else { continue }
            let divVal = toDivValue(value)
            finalVariables[stateVarName] = divVal
            EngineState.shared.pushUpdate(name: stateVarName, value: divVal)
        }
        // `?out=` receives the tool's primary result as a card variable.
        if let out = payload["out"]?.contentOrNull ?? options["out"],
           WorkspaceVariableScope.isValid(out),
           let primary = primaryValue(outcome.dataMap) {
            let divVal = toDivValue(primary)
            finalVariables[out] = divVal
            EngineState.shared.pushUpdate(name: out, value: divVal)
        }

        return ToolExecutionOutcome(
            success: !failureStatuses.contains(outcome.dataMap["status"] as? String ?? ""),
            toolId: schema.toolId,
            operation: effectiveOperation,
            summary: outcome.summary,
            latencyMs: totalLatency,
            resultData: outcome.resultJson,
            outputVariables: finalVariables
        )
    }

    static func normalizeToolId(_ raw: String) -> String {
        switch raw.lowercased() {
        case "scan", "scanner", "scan-code", "vision.scan_code@1", "vision.scan_code", "scan-barcode", "scan-qr", "barcode", "qr", "ocr", "read-text", "text-recognition": return "scan"
        case "haptics", "device.haptics", "device.haptics@1", "vibrate": return "haptics"
        case "beeper", "device.beeper", "device.beeper@1", "tone", "audio": return "beeper"
        case "camera", "photo": return "camera"
        case "vectorize", "vector", "embed", "embed-text", "embed-image": return "vectorize"
        case "embedding", "embeddings": return "embedding"
        case "codec", "codecs", "encoding", "data.codec", "data.codec@1", "text.codec", "text.codec@1": return "codec"
        case "screen", "device.screen", "device.screen@1", "screen-capture", "screen-recording": return "screen"
        case "clipboard", "device.clipboard": return "clipboard"
        case "biometrics", "auth.biometrics": return "biometrics"
        case "crypto", "webcrypto", "crypto.subtle", "web.crypto", "crypto@1": return "crypto"
        case "mobilenetv4-small", "mobilenetv4", "mobilenet", "vision.identify_product@1", "identify-product": return "MobileNetV4-small"
        case "push", "network.push", "network.push@1", "alerts": return "push"
        case "offline-cache", "offline_cache", "storage.offline_cache", "cache": return "offline-cache"
        case "realtime-ws", "realtime_ws", "network.realtime", "realtime", "ws": return "realtime-ws"
        case "net", "network.transfer", "network.transfer@1", "network", "http", "transfer": return "net"
        case "print", "printer", "device.printer", "device.printer@1", "bluetooth.print", "pos.print": return "print"
        case "code-generate", "code_gen", "codegen", "generate-code", "generate_code", "barcode-generate", "qr-generate", "vision.generate_code@1", "vision.generate_code": return "code-generate"
        case "keep-awake", "keep_awake", "keepawake", "device.keep_awake", "device.keep_awake@1", "wakelock": return "keep-awake"
        case "files", "file", "storage.files", "storage.files@1", "file-store", "fs": return "files"
        default: return raw
        }
    }

    // MARK: Handlers

    private static func executeScan(operation: String, options: [String: String], payload: JsonValue) async -> InternalToolResult {
        if operation.lowercased() == "ocr" {
            return await executeOcr(options: options, payload: payload)
        }

        let targetFormatRaw = payload["target_format"]?.contentOrNull ?? options["target_format"]
            ?? payload["format"]?.contentOrNull ?? options["format"] ?? "both"
        let imageRef = payload["image"]?.contentOrNull ?? payload["uri"]?.contentOrNull
            ?? options["image"] ?? options["uri"]
        let declaredRaw = payload["raw_value"]?.contentOrNull ?? payload["simulated_code"]?.contentOrNull
            ?? payload["code"]?.contentOrNull ?? options["simulated_code"] ?? options["code"] ?? options["raw_value"]
        let wantsCamera = (payload["camera"]?.contentOrNull ?? options["camera"]) != "false"

        // Pixels first: an explicit image is decoded, and a bare scan opens the viewfinder.
        // A format is never inferred from the length of the payload — a 13-digit string is not
        // an EAN-13 until a decoder says so.
        var decoded: ScanResult?
        if let imageRef, let sink = imageDecodeSink {
            decoded = await sink(imageRef)
        }
        if decoded == nil, imageRef == nil, declaredRaw == nil, wantsCamera, let sink = liveScanSink {
            decoded = await sink()
        }

        guard let rawValue = decoded?.rawValue ?? declaredRaw else {
            let data: [String: Any] = [
                "status": "NO_INPUT",
                "error": "Provide a camera frame, an image uri, or a code payload"
            ]
            return InternalToolResult(
                summary: "Scan needs a code, an image or a camera host",
                dataMap: data,
                resultJson: data.mapValues { JsonValue.string("\($0)") }.asJsonValue
            )
        }

        let declaredFormat = payload["format"]?.contentOrNull ?? payload["symbology"]?.contentOrNull
            ?? options["symbology"] ?? options["format"]
        let detectedFormat = decoded?.format ?? declaredFormat.map { ScanFormat.canonical($0) } ?? "UNKNOWN"
        let detectedType = decoded?.type
            ?? (detectedFormat == "UNKNOWN" ? "UNKNOWN" : ScanFormat.typeOf(detectedFormat))

        guard ScanFormat.matches(detectedFormat, target: targetFormatRaw) else {
            let data: [String: Any] = [
                "status": "FORMAT_MISMATCH",
                "error": "Scanned format [\(detectedFormat)] does not match target_format [\(targetFormatRaw)]",
                "raw_value": rawValue, "detected_format": detectedFormat,
                "detected_type": detectedType, "target_format": targetFormatRaw
            ]
            return InternalToolResult(
                summary: "Scan Rejected: expected \(targetFormatRaw), got \(detectedFormat)",
                dataMap: data,
                resultJson: data.mapValues { JsonValue.string("\($0)") }.asJsonValue
            )
        }

        let data: [String: Any] = [
            "raw_value": rawValue, "format": detectedFormat, "type": detectedType,
            "bytes_length": rawValue.utf8.count, "status": "SUCCESS", "timestamp": ToolSupport.nowMs()
        ]
        return InternalToolResult(
            summary: "Decoded \(detectedType) [\(detectedFormat)]: \(rawValue)",
            dataMap: data,
            resultJson: data.mapValues { JsonValue.string("\($0)") }.asJsonValue
        )
    }

    /// Text recognition. Mirrors Android's `tools://scan/ocr`: a still image when one is given,
    /// otherwise the camera stream read through `OcrFrameConsensus`, so only text that several
    /// consecutive frames agree on is reported.
    private static func executeOcr(options: [String: String], payload: JsonValue) async -> InternalToolResult {
        guard let sink = textRecognitionSink else {
            return unsupported("Text recognition", reason: "No OCR host is installed")
        }
        var imageRef = payload["image"]?.contentOrNull ?? payload["uri"]?.contentOrNull
            ?? options["image"] ?? options["uri"]
        let allowCamera = (payload["camera"]?.contentOrNull ?? options["camera"]) != "false"
        if imageRef == nil, !allowCamera, let picker = imageSourceSink {
            imageRef = await picker(false)
        }
        let frames = Int(payload["frames"]?.contentOrNull ?? options["frames"] ?? "") ?? 2
        let similarity = Double(payload["similarity"]?.contentOrNull ?? options["similarity"] ?? "") ?? 0.90

        guard let result = await sink(imageRef, allowCamera, max(1, frames), similarity) else {
            let data: [String: Any] = [
                "status": "NO_INPUT",
                "error": "No text could be read from the supplied image or camera stream"
            ]
            return InternalToolResult(
                summary: "OCR needs an image or a camera host",
                dataMap: data,
                resultJson: data.mapValues { JsonValue.string("\($0)") }.asJsonValue
            )
        }

        let data: [String: Any] = [
            "text": result.text,
            "confidence": result.confidence,
            "block_count": result.blockCount,
            "status": "SUCCESS",
            "timestamp": ToolSupport.nowMs()
        ]
        return InternalToolResult(
            summary: "Read \(result.blockCount) text block(s)",
            dataMap: data,
            resultJson: data.mapValues { JsonValue.string("\($0)") }.asJsonValue
        )
    }

    private static func executeHaptics(operation: String, options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        if !["default", "perform", "invoke"].contains(operation) {
            if ["stop", "cancel", "status", "capabilities"].contains(operation) { merged["op"] = operation }
            else { merged["pattern"] = operation }
        }
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await HapticsTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Haptics", successSummary: "Haptic \(merged["pattern"] ?? operation) executed")
    }

    private static func executeBeeper(operation: String, options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        if !["default", "invoke"].contains(operation) { merged["op"] = operation }
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await BeeperTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Audio synthesis", successSummary: "Tone played (\(options["frequency_hz"] ?? operation))")
    }

    private static func executeCamera(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await CameraTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Camera", successSummary: "Camera \(operation) completed successfully")
    }

    private static func executeVectorize(
        operation: String,
        payload: JsonValue,
        capability: String = "vectorize"
    ) async -> InternalToolResult {
        let op = operation.lowercased().isEmpty ? "text" : operation.lowercased()
        var merged = ["op": op]
        for key in ["text", "uri", "a", "b"] {
            if let v = payload[key]?.contentOrNull { merged[key] = v }
        }
        if merged["uri"] == nil, let img = payload["image"]?.contentOrNull { merged["uri"] = img }
        let result = await VectorizeTool(capability: capability).invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Embedding", successSummary: "\(capability)/\(op) completed")
    }

    private static func executeImageManipulation(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        if !["default", "invoke"].contains(operation) { merged["op"] = operation }
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await ImageManipulationTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Image manipulation", successSummary: "Image processing [\(operation)] completed")
    }

    private static func executeClipboard(options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        merged["op"] = options["op"] ?? options["action"] ?? "copy"
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await ClipboardTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Clipboard", successSummary: "Clipboard \(merged["op"] ?? "copy") completed")
    }

    private static func executeBiometrics(options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await BiometricsTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Biometrics", successSummary: "Supervisor authorization granted")
    }

    private static func executeCrypto(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await CryptoTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Web Crypto", successSummary: "crypto \(operation) completed")
    }

    private static func executeMobileNetV4(options: [String: String], payload: JsonValue, tenantId: String) -> InternalToolResult {
        // No image classifier ships with the iOS build. Reporting a canned SKU would make a
        // failed inference look successful, so refuse with a reason the card can render.
        unsupported("Image classification", reason: "No on-device classifier is bundled on iOS")
    }

    private static func unsupported(_ label: String, reason: String) -> InternalToolResult {
        InternalToolResult(
            summary: "\(label) unsupported: \(reason)",
            dataMap: ["status": "UNSUPPORTED", "reason": reason],
            resultJson: .object([("status", .string("UNSUPPORTED")), ("reason", .string(reason))])
        )
    }

    private static func executePush(operation: String, options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await PushAlertTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Push alert", successSummary: "Push alert dispatched")
    }

    private static func executeOfflineCache(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await OfflineCacheTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Offline cache", successSummary: "Offline cache \(operation) completed")
    }

    private static func executeRealtimeWs(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await RealtimeWsTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Realtime channel", successSummary: "Realtime channel \(operation) completed")
    }

    private static func executeNet(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await netTool.invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Network transfer", successSummary: "Network \(operation) completed")
    }

    private static func executePrint(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await printTool.invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Bluetooth printer", successSummary: "Printer \(operation) completed")
    }

    private static func executeCodeGenerate(operation: String, options: [String: String], payload: JsonValue, tenantId: String) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await CodeGenerateTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Code generator", successSummary: "Code \(operation) generated")
    }

    private static func executeCodec(operation: String, options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        merged["op"] = operation == "default" ? (options["op"] ?? "base64") : operation
        for (k, v) in payload.asDictionary where k != "output" && k != "options" {
            merged[k] = v.contentOrNull ?? v.serialized
        }
        let result = await CodecTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Codec", successSummary: "Codec \(merged["op"] ?? operation) executed")
    }

    private static func executeScreen(
        operation: String,
        options: [String: String],
        payload: JsonValue,
        tenantId: String
    ) async -> InternalToolResult {
        var merged = options
        if !["default", "invoke"].contains(operation) { merged["op"] = operation }
        for (k, v) in payload.asDictionary where k != "output" && k != "options" {
            merged[k] = v.contentOrNull ?? v.serialized
        }
        let result = await ScreenTool().invoke(args: ToolArgs(merged), ctx: ToolContext(workspaceId: tenantId))
        return internalFromToolResult(result, label: "Screen", successSummary: "Screen \(merged["op"] ?? operation) executed")
    }

    private static func executeKeepAwake(operation: String, options: [String: String], payload: JsonValue) async -> InternalToolResult {
        var merged = options
        if !["default", "invoke"].contains(operation) { merged["op"] = operation }
        for (k, v) in payload.asDictionary { merged[k] = v.contentOrNull ?? v.serialized }
        let result = await KeepAwakeTool().invoke(args: ToolArgs(merged), ctx: ToolContext())
        return internalFromToolResult(result, label: "Keep-awake", successSummary: "Keep-awake \(merged["op"] ?? operation) executed")
    }

    private static func executeFiles(
        operation: String,
        options: [String: String],
        payload: JsonValue,
        tenantId: String
    ) async -> InternalToolResult {
        var merged = options
        if !["default", "invoke"].contains(operation) { merged["op"] = operation }
        for (k, v) in payload.asDictionary where k != "output" && k != "options" {
            merged[k] = v.contentOrNull ?? v.serialized
        }
        let result = await FilesTool().invoke(
            args: ToolArgs(merged),
            ctx: ToolContext(workspaceId: tenantId)
        )
        return internalFromToolResult(result, label: "Files", successSummary: "Files [\(merged["op"] ?? operation)] completed")
    }

    private static func executeGenericFallback(toolId: String, operation: String, payload: JsonValue) -> InternalToolResult {
        // An unknown id used to report SUCCESS, which made typos look like they had run.
        unsupported("Tool \(toolId)", reason: "No handler for tool '\(toolId)'")
    }

    private static func toDivValue(_ value: Any) -> DivVariableValue {
        if let b = ExactValue.bool(value) { return .bool(b) }
        if let i = ExactValue.int(value) { return .intVal(i) }
        if let d = ExactValue.double(value) {
            return (d == d.rounded() && !d.isInfinite) ? .intVal(Int64(d)) : .doubleVal(d)
        }
        return .str("\(value)")
    }

    private static func internalFromToolResult(_ result: ToolResult, label: String, successSummary: String) -> InternalToolResult {
        switch result {
        case let .success(data):
            let map = data.reduce(into: [String: Any]()) { acc, kv in acc[kv.key] = kv.value }
            return InternalToolResult(
                summary: successSummary,
                dataMap: map,
                resultJson: .object(data.map { ($0.key, JsonValue.fromAny($0.value)) })
            )
        case let .failed(_, message):
            return InternalToolResult(
                summary: "\(label) failed: \(message)",
                dataMap: ["status": "FAILED", "error": message],
                resultJson: .object([("status", .string("FAILED")), ("error", .string(message))])
            )
        case let .unsupported(_, reason):
            return InternalToolResult(
                summary: "\(label) unsupported: \(reason)",
                dataMap: ["status": "UNSUPPORTED", "reason": reason],
                resultJson: .object([("status", .string("UNSUPPORTED")), ("reason", .string(reason))])
            )
        case let .permissionDenied(_, permission):
            return InternalToolResult(
                summary: "\(label) permission denied: \(permission)",
                dataMap: ["status": "DENIED", "permission": permission],
                resultJson: .object([("status", .string("DENIED")), ("permission", .string(permission))])
            )
        }
    }
    /// `?a=b&c=d` → `[a: b, c: d]`, percent-decoded and `+` treated as a space.
    static func parseQuery(_ query: String) -> [String: String] {
        guard !query.isEmpty else { return [:] }
        var out: [String: String] = [:]
        for pair in query.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard let rawKey = parts.first else { continue }
            let key = rawKey.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? String(rawKey)
            let rawValue = parts.count > 1 ? String(parts[1]) : ""
            out[key] = rawValue.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? rawValue
        }
        return out
    }

    /// The value `?out=` receives when the card did not name a field.
    static func primaryValue(_ data: [String: Any]) -> Any? {
        let preferred = ["value", "text", "code", "result", "raw_value", "payload_json", "url", "uri", "channels_json"]
        for key in preferred {
            if let value = data[key] { return value }
        }
        return data.sorted { $0.key < $1.key }.first?.value
    }

}

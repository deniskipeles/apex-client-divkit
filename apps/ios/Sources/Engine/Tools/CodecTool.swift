import Foundation
import Contract

/// `data.codec@1` — the pure codec family (Base64 / Base45 / JSON). Mirrors Android
/// `engine.tools.impl.CodecTool` and the shared `packages/pos-ui/src/android-runtime/codec.ts`.
///
/// Stateless and dependency-free: no file, no network, no key. A card composes these operations
/// with `doc.*` when it needs storage, which is why the chunk envelope (`C1|<transfer>|<index>|
/// <total>|<checksum>|<payload>`) is generic and its limits are caller-supplied.
public final class CodecTool: ToolHandler {
    public let capability = "data.codec@1"
    public let requiredPermissions: Set<String> = []

    public init() {}

    public func invoke(args: ToolArgs, ctx: ToolContext) async -> ToolResult {
        let operation = (args["op"] ?? args["operation"] ?? args["codec"] ?? "base64").lowercased()
        switch CodecOps.run(operation: operation, args: args) {
        case let .ok(data):
            return ToolSupport.success(data)
        case let .fail(message):
            return .failed(tool: capability, message: message)
        }
    }
}

enum CodecOps {
    static let alphabet: [Character] = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:")
    static let defaultMaxBytes = 500
    static let defaultMaxChunks = 32
    static let envelopePrefix = "C1"

    static func run(operation: String, args: ToolArgs) -> Outcome {
        let encoding = (args["encoding"] ?? "base45").lowercased()
        switch operation {
        case "base64":
            guard let text = args["text"] ?? args["value"] else { return .fail("missing text argument") }
            let urlSafe = flag(args["url_safe"])
            if action(args) == "decode" {
                guard let decoded = decodeText(text, urlSafe: urlSafe) else { return .fail("invalid base64") }
                return .ok([
                    "status": "SUCCESS", "encoding": "base64", "action": "decode",
                    "text": decoded, "length": decoded.count,
                ])
            }
            let encoded = encodeText(text, urlSafe: urlSafe)
            return .ok([
                "status": "SUCCESS", "encoding": "base64", "action": "encode",
                "text": encoded, "length": encoded.count,
            ])
        case "base45":
            guard let text = args["text"] ?? args["value"] else { return .fail("missing text argument") }
            if action(args) == "decode" {
                guard let bytes = try? Base45.decode(text),
                      let decoded = String(bytes: bytes, encoding: .utf8)
                else { return .fail("invalid base45") }
                return .ok([
                    "status": "SUCCESS", "encoding": "base45", "action": "decode",
                    "text": decoded, "length": decoded.count,
                ])
            }
            let encoded = Base45.encode(Array(text.utf8))
            return .ok([
                "status": "SUCCESS", "encoding": "base45", "action": "encode",
                "text": encoded, "length": encoded.count,
            ])
        case "json", "json/validate", "validate":
            return validate(args)
        case "json/extract", "extract":
            return extract(args)
        case "json/stringify", "stringify":
            return stringify(args)
        case "json/chunk", "chunk":
            return chunk(args, encoding: encoding)
        case "json/assemble", "assemble":
            return assemble(args, encoding: encoding)
        default:
            return .fail("Unsupported codec '\(operation)'")
        }
    }

    // MARK: - JSON operations

    private static func validate(_ args: ToolArgs) -> Outcome {
        guard let raw = args["json"] ?? args["text"] else { return .fail("missing json argument") }
        guard let parsed = JsonValue.parse(raw) else {
            return .ok(["status": "INVALID", "valid": false, "error": "Invalid JSON"])
        }
        let kind: String
        switch parsed {
        case .array: kind = "array"
        case .object: kind = "object"
        default: kind = "scalar"
        }
        return .ok(["status": "SUCCESS", "valid": true, "kind": kind])
    }

    private static func extract(_ args: ToolArgs) -> Outcome {
        guard let raw = args["json"] ?? args["text"] else { return .fail("missing json argument") }
        guard let root = JsonValue.parse(raw) else { return .fail("Invalid JSON") }

        var values: [String] = []
        var missing: [String] = []
        for path in stringArray(args["paths"] ?? args["keys"]) {
            if let found = traverse(root, path) {
                values.append(text(of: found))
            } else {
                values.append("")
                missing.append(path)
            }
        }

        var data: [String: Any?] = [
            "status": "SUCCESS", "values": jsonArray(values), "count": values.count,
            "missing": jsonArray(missing),
        ]
        if let subtreePath = args["subtree_path"] ?? args["subtree"] {
            data["subtree_json"] = traverse(root, subtreePath)?.serialized ?? ""
            data["subtree_path"] = subtreePath
        }
        return .ok(data)
    }

    private static func stringify(_ args: ToolArgs) -> Outcome {
        let keys = stringArray(args["keys"])
        let values = jsonArrayValue(args["values"])
        let result: String

        if !keys.isEmpty {
            let pairs: [(String, JsonValue)] = keys.enumerated().map { index, key in
                (key, index < values.count ? values[index] : .null)
            }
            result = JsonValue.object(pairs).serialized
        } else {
            guard let raw = args["json"] ?? args["text"] else { return .fail("missing json or keys/values") }
            guard let parsed = JsonValue.parse(raw) else { return .fail("Invalid JSON") }
            result = parsed.serialized
        }
        return .ok(["status": "SUCCESS", "json": result, "length": result.count])
    }

    private static func chunk(_ args: ToolArgs, encoding: String) -> Outcome {
        guard let raw = args["json"] ?? args["text"] else { return .fail("missing json argument") }
        guard encoding == "base45" || encoding == "base64" else {
            return .fail("Unsupported chunk encoding '\(encoding)'")
        }
        let maxBytes = min(max(int(args["max_bytes"]) ?? defaultMaxBytes, 64), defaultMaxBytes)
        let maxChunks = min(max(int(args["max_chunks"]) ?? defaultMaxChunks, 1), defaultMaxChunks)
        let bytes = Array(raw.utf8)
        let transferId = randomId()
        let checksum = String(WorkspaceCipher.sha256Hex(Data(bytes)).prefix(12))
        let prefix = "\(envelopePrefix)|\(transferId)|00|00|\(checksum)|"

        var chunks: [String] = []
        var offset = 0
        while offset < bytes.count {
            var take = min(maxBytes, bytes.count - offset)
            var candidate = ""
            while take > 0 {
                candidate = prefix + encode(bytes: Array(bytes[offset..<(offset + take)]), encoding: encoding)
                if candidate.unicodeScalars.count <= maxBytes { break }
                take -= 1
            }
            if take <= 0 { return .fail("max_bytes=\(maxBytes) is too small for the envelope") }
            chunks.append(candidate)
            offset += take
        }
        if chunks.count > maxChunks {
            return .fail("Transfer needs \(chunks.count) QR chunks, maximum is \(maxChunks)")
        }

        let total = chunks.count
        let finalized = chunks.enumerated().map { index, chunk in
            chunk.replacingOccurrences(
                of: "\(envelopePrefix)|\(transferId)|00|00|",
                with: "\(envelopePrefix)|\(transferId)|\(pad(index))|\(pad(total))|"
            )
        }
        return .ok([
            "status": "SUCCESS", "encoding": encoding, "transfer_id": transferId,
            "checksum": checksum, "chunks": jsonArray(finalized), "count": total, "raw_bytes": bytes.count,
            "max_bytes": maxBytes, "max_chunks": maxChunks,
        ])
    }

    private static func assemble(_ args: ToolArgs, encoding: String) -> Outcome {
        let chunks = stringArray(args["chunks"] ?? args["blocks"])
        guard !chunks.isEmpty else { return .fail("missing chunks array") }
        guard encoding == "base45" || encoding == "base64" else {
            return .fail("Unsupported chunk encoding '\(encoding)'")
        }

        var transferId = ""
        var checksum = ""
        var total = -1
        var byIndex: [Int: String] = [:]

        for chunk in chunks {
            let parts = chunk.split(separator: "|", maxSplits: 6, omittingEmptySubsequences: false).map(String.init)
            guard parts.count == 6, parts[0] == envelopePrefix else { return .fail("Malformed chunk envelope") }
            guard let index = strictInt(parts[2]) else { return .fail("Malformed chunk index") }
            guard let declaredTotal = strictInt(parts[3]) else { return .fail("Malformed chunk total") }
            if total >= 0 && total != declaredTotal { return .fail("Chunk totals do not match") }
            if !transferId.isEmpty && transferId != parts[1] { return .fail("Chunk transfer ids do not match") }
            transferId = parts[1]
            checksum = parts[4]
            total = declaredTotal
            byIndex[index] = parts[5]
        }

        var missing: [String] = []
        for index in 0..<max(total, 0) where byIndex[index] == nil { missing.append(pad(index)) }
        if !missing.isEmpty {
            return .ok([
                "status": "PARTIAL", "transfer_id": transferId, "checksum": checksum,
                "missing": jsonArray(missing), "count": chunks.count, "expected": total,
            ])
        }

        var bytes: [UInt8] = []
        for index in 0..<max(total, 0) {
            bytes.append(contentsOf: decode(text: byIndex[index] ?? "", encoding: encoding))
        }
        let digest = String(WorkspaceCipher.sha256Hex(Data(bytes)).prefix(12))
        guard digest == checksum else {
            return .ok([
                "status": "FAILED", "transfer_id": transferId, "checksum": checksum,
                "checksum_ok": false, "error": "Checksum mismatch", "count": chunks.count,
            ])
        }
        let json = String(bytes: bytes, encoding: .utf8) ?? ""
        return .ok([
            "status": "COMPLETE", "encoding": encoding, "transfer_id": transferId,
            "checksum": checksum, "checksum_ok": true, "json": json, "count": total,
            "raw_bytes": bytes.count, "missing": jsonArray([]),
        ])
    }

    // MARK: - Encoding primitives

    static func encodeBytes(_ bytes: [UInt8], encoding: String) -> String {
        encode(bytes: bytes, encoding: encoding)
    }

    private static func encode(bytes: [UInt8], encoding: String) -> String {
        if encoding == "base64" {
            return Data(bytes).base64EncodedString()
        }
        return Base45.encode(bytes)
    }

    private static func decode(text: String, encoding: String) -> [UInt8] {
        if encoding == "base64" {
            return Array(Data(base64Encoded: text) ?? Data())
        }
        return (try? Base45.decode(text)) ?? []
    }

    private static func encodeText(_ text: String, urlSafe: Bool) -> String {
        let encoded = Data(text.utf8).base64EncodedString()
        guard urlSafe else { return encoded }
        return encoded
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func decodeText(_ text: String, urlSafe: Bool) -> String? {
        var candidate = text
        if urlSafe || candidate.contains("-") || candidate.contains("_") {
            candidate = candidate
                .replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/")
            while candidate.count % 4 != 0 { candidate += "=" }
        }
        guard let data = Data(base64Encoded: candidate) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    // MARK: - Helpers

    private static func traverse(_ root: JsonValue, _ path: String) -> JsonValue? {
        var current: JsonValue = root
        for segment in path.split(separator: ".", omittingEmptySubsequences: false).map(String.init) {
            switch current {
            case let .array(items):
                guard let index = strictInt(segment), index >= 0, index < items.count else { return nil }
                current = items[index]
            case let .object(pairs):
                guard let next = pairs.first(where: { $0.0 == segment })?.1 else { return nil }
                current = next
            default:
                return nil
            }
        }
        return current
    }

    private static func text(of value: JsonValue) -> String {
        switch value {
        case .null: return ""
        case let .string(s): return s
        default: return value.contentOrNull ?? ""
        }
    }

    private static func jsonArray(_ values: [String]) -> String {
        JsonValue.array(values.map { .string($0) }).serialized
    }

    /// A JSON array kept as typed values, so `["2","1"]` stringifies as `"2"` not `2` (which is
    /// what `JSON.stringify` does with the array a card hands over).
    private static func jsonArrayValue(_ raw: String?) -> [JsonValue] {
        guard let raw, let parsed = JsonValue.parse(raw), case let .array(items) = parsed else { return [] }
        return items
    }

    private static func action(_ args: ToolArgs) -> String {
        switch (args["action"] ?? args["mode"] ?? "encode").lowercased() {
        case "d", "dec": return "decode"
        case "e", "enc": return "encode"
        case let other: return other
        }
    }

    private static func flag(_ raw: String?) -> Bool {
        guard let raw else { return false }
        let clean = raw.trimmingCharacters(in: .whitespaces).lowercased()
        return clean == "true" || clean == "1"
    }

    private static func int(_ raw: String?) -> Int? {
        guard let raw else { return nil }
        return strictInt(raw.trimmingCharacters(in: .whitespaces))
    }

    private static func strictInt(_ raw: String) -> Int? {
        guard !raw.isEmpty, raw.range(of: "^-?[0-9]+$", options: .regularExpression) != nil else { return nil }
        return Int(raw)
    }

    private static func pad(_ value: Int) -> String {
        value < 10 ? "0\(value)" : String(value)
    }

    private static func randomId() -> String {
        var bytes = [UInt8](repeating: 0, count: 4)
        for index in bytes.indices { bytes[index] = UInt8.random(in: 0...255) }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }

    /// A JSON array arrives either as a real array or as a JSON-encoded string (a card variable).
    private static func arrayValue(_ raw: String?) -> [String] {
        guard let raw else { return [] }
        guard let parsed = JsonValue.parse(raw), case let .array(items) = parsed else { return [] }
        return items.map { text(of: $0) }
    }

    private static func stringArray(_ raw: String?) -> [String] {
        arrayValue(raw)
    }

    enum Outcome {
        case ok([String: Any?])
        case fail(String)
    }
}

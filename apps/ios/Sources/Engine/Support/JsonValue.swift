import Foundation

/// Ordered JSON model mirroring kotlinx.serialization's `JsonElement` tree.
///
/// The Android engine builds DivKit payloads and query results out of a small, ordered JSON
/// value type. `JSONSerialization` uses unordered dictionaries and collapses number types, so
/// the engine's own ordered model is mirrored here to keep field order and integer/double
/// distinction identical across platforms.
public indirect enum JsonValue: Sendable, Equatable {
    case null
    case bool(Bool)
    case int(Int64)
    case double(Double)
    case string(String)
    case array([JsonValue])
    case object([(String, JsonValue)])

    public static func == (lhs: JsonValue, rhs: JsonValue) -> Bool {
        switch (lhs, rhs) {
        case (.null, .null): return true
        case let (.bool(a), .bool(b)): return a == b
        case let (.int(a), .int(b)): return a == b
        case let (.double(a), .double(b)): return a == b
        case let (.string(a), .string(b)): return a == b
        case let (.array(a), .array(b)): return a == b
        case let (.object(a), .object(b)):
            guard a.count == b.count else { return false }
            for (l, r) in zip(a, b) where l.0 != r.0 || l.1 != r.1 { return false }
            return true
        default: return false
        }
    }
}

public extension JsonValue {
    // MARK: Object access

    subscript(key: String) -> JsonValue? {
        guard case let .object(pairs) = self else { return nil }
        return pairs.first { $0.0 == key }?.1
    }

    var isNull: Bool { if case .null = self { return true }; return false }

    var objectPairs: [(String, JsonValue)]? {
        if case let .object(pairs) = self { return pairs }
        return nil
    }

    var arrayValue: [JsonValue]? {
        if case let .array(items) = self { return items }
        return nil
    }

    // MARK: Primitive coercion (kotlinx `jsonPrimitive.contentOrNull`/`longOrNull`/…)

    /// Raw textual content of a primitive, or the compact JSON of a composite.
    var contentOrNull: String? {
        switch self {
        case .null: return nil
        case let .bool(b): return b ? "true" : "false"
        case let .int(i): return String(i)
        case let .double(d): return JsonValue.doubleString(d)
        case let .string(s): return s
        case .array, .object: return serialized
        }
    }

    var stringOrNull: String? {
        if case let .string(s) = self { return s }
        return nil
    }

    var intOrNull: Int64? {
        switch self {
        case let .int(i): return i
        case let .double(d): return d == d.rounded() ? Int64(d) : nil
        default: return nil
        }
    }

    var longOrNull: Int64? { intOrNull }

    var doubleOrNull: Double? {
        switch self {
        case let .int(i): return Double(i)
        case let .double(d): return d
        default: return nil
        }
    }

    var boolOrNull: Bool? {
        switch self {
        case let .bool(b): return b
        case let .string(s):
            if s == "true" || s == "1" { return true }
            if s == "false" || s == "0" { return false }
            return nil
        case let .int(i): return i != 0
        default: return nil
        }
    }

    /// True for a JSON string literal.
    /// Converts a runtime `Any` (as produced by tool result maps) into a typed `JsonValue`,
    /// preserving Bool/Int/Int64/Double/Float and falling back to a string.
    static func fromAny(_ value: Any) -> JsonValue {
        switch value {
        case let b as Bool: return .bool(b)
        case let i as Int: return .int(Int64(i))
        case let i as Int64: return .int(i)
        case let d as Double: return .double(d)
        case let f as Float: return .double(Double(f))
        case let s as String: return .string(s)
        case let j as JsonValue: return j
        default: return .string("\(value)")
        }
    }

    var isString: Bool { if case .string = self { return true }; return false }

    // MARK: Serialization

    /// Compact serialization with a stable key order (declaration order for objects).
    var serialized: String {
        switch self {
        case .null: return "null"
        case let .bool(b): return b ? "true" : "false"
        case let .int(i): return String(i)
        case let .double(d): return JsonValue.doubleString(d)
        case let .string(s): return JsonValue.quote(s)
        case let .array(items):
            return "[" + items.map { $0.serialized }.joined(separator: ",") + "]"
        case let .object(pairs):
            return "{" + pairs.map { JsonValue.quote($0.0) + ":" + $0.1.serialized }.joined(separator: ",") + "}"
        }
    }

    static func doubleString(_ d: Double) -> String {
        if d.isNaN || d.isInfinite { return "null" }
        if d == d.rounded(), d.magnitude < 9.007199254740992e15 {
            return String(Int64(d))
        }
        return String(d)
    }

    static func quote(_ s: String) -> String {
        var out = "\""
        for c in s.unicodeScalars {
            switch c {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if c.value < 0x20 {
                    out += String(format: "\\u%04x", c.value)
                } else {
                    out.unicodeScalars.append(c)
                }
            }
        }
        return out + "\""
    }
}

// MARK: - Parsing

public extension JsonValue {
    /// Parses a JSON document with an ordered scanner.
    ///
    /// `JSONSerialization` is not used here: on Linux it reports the numbers `1` and `0` with an
    /// `objCType` of `"c"`, which is indistinguishable from a boolean, so a manifest version of
    /// `{major: 1, minor: 7, patch: 0}` decoded as `{major: true, minor: 7, patch: false}`.
    static func parse(_ text: String) -> JsonValue? {
        var scanner = JsonScanner(bytes: Array(text.utf8))
        scanner.skipWhitespace()
        guard let value = scanner.parseValue() else { return nil }
        scanner.skipWhitespace()
        return scanner.isAtEnd ? value : nil
    }

    static func from(_ raw: Any) -> JsonValue {
        if raw is NSNull { return .null }
        if let s = raw as? String { return .string(s) }
        if let b = raw as? Bool { return .bool(b) }
        if let n = raw as? NSNumber {
            if String(cString: n.objCType) == "c" { return .bool(n.boolValue) }
            let d = n.doubleValue
            if d == d.rounded(), d.magnitude < 9.007199254740992e15 { return .int(Int64(d)) }
            return .double(d)
        }
        if let arr = raw as? [Any] { return .array(arr.map { JsonValue.from($0) }) }
        if let dict = raw as? [String: Any] {
            return .object(dict.keys.sorted().map { ($0, JsonValue.from(dict[$0]!)) })
        }
        return .string(String(describing: raw))
    }

    /// A JSON object's pairs as a `[String: JsonValue]` dictionary (unordered).
    var asDictionary: [String: JsonValue] {
        guard case let .object(pairs) = self else { return [:] }
        return Dictionary(pairs, uniquingKeysWith: { _, b in b })
    }
}

public extension Dictionary where Key == String, Value == JsonValue {
    /// Wraps a dictionary as a JSON object with sorted keys, matching kotlinx `JsonObject`.
    var asJsonValue: JsonValue {
        .object(keys.sorted().map { ($0, self[$0]!) })
    }
}


// MARK: - Ordered JSON scanner

/// Recursive-descent JSON reader. Keeps object key order (filters read the first pair) and
/// distinguishes `true`/`false` from `1`/`0`.
private struct JsonScanner {
    let bytes: [UInt8]
    var index = 0

    init(bytes: [UInt8]) { self.bytes = bytes }

    var isAtEnd: Bool { index >= bytes.count }

    mutating func skipWhitespace() {
        while index < bytes.count {
            switch bytes[index] {
            case 0x20, 0x09, 0x0A, 0x0D: index += 1
            default: return
            }
        }
    }

    mutating func parseValue() -> JsonValue? {
        skipWhitespace()
        guard index < bytes.count else { return nil }
        switch bytes[index] {
        case UInt8(ascii: "{"): return parseObject()
        case UInt8(ascii: "["): return parseArray()
        case UInt8(ascii: "\""): return parseString().map { .string($0) }
        case UInt8(ascii: "t"): return literal("true") ? .bool(true) : nil
        case UInt8(ascii: "f"): return literal("false") ? .bool(false) : nil
        case UInt8(ascii: "n"): return literal("null") ? .null : nil
        default: return parseNumber()
        }
    }

    private mutating func literal(_ word: String) -> Bool {
        let bytesOfWord = Array(word.utf8)
        guard index + bytesOfWord.count <= bytes.count else { return false }
        guard Array(bytes[index..<(index + bytesOfWord.count)]) == bytesOfWord else { return false }
        index += bytesOfWord.count
        return true
    }

    private mutating func parseObject() -> JsonValue? {
        index += 1
        var pairs: [(String, JsonValue)] = []
        skipWhitespace()
        if index < bytes.count, bytes[index] == UInt8(ascii: "}") {
            index += 1
            return .object(pairs)
        }
        while index < bytes.count {
            skipWhitespace()
            guard let key = parseString() else { return nil }
            skipWhitespace()
            guard index < bytes.count, bytes[index] == UInt8(ascii: ":") else { return nil }
            index += 1
            guard let value = parseValue() else { return nil }
            pairs.append((key, value))
            skipWhitespace()
            guard index < bytes.count else { return nil }
            if bytes[index] == UInt8(ascii: ",") {
                index += 1
                continue
            }
            if bytes[index] == UInt8(ascii: "}") {
                index += 1
                return .object(pairs)
            }
            return nil
        }
        return nil
    }

    private mutating func parseArray() -> JsonValue? {
        index += 1
        var items: [JsonValue] = []
        skipWhitespace()
        if index < bytes.count, bytes[index] == UInt8(ascii: "]") {
            index += 1
            return .array(items)
        }
        while index < bytes.count {
            guard let value = parseValue() else { return nil }
            items.append(value)
            skipWhitespace()
            guard index < bytes.count else { return nil }
            if bytes[index] == UInt8(ascii: ",") {
                index += 1
                continue
            }
            if bytes[index] == UInt8(ascii: "]") {
                index += 1
                return .array(items)
            }
            return nil
        }
        return nil
    }

    private mutating func parseString() -> String? {
        guard index < bytes.count, bytes[index] == UInt8(ascii: "\"") else { return nil }
        index += 1
        var scalars = String.UnicodeScalarView()
        var buffer: [UInt8] = []
        func flush() {
            if !buffer.isEmpty {
                scalars.append(contentsOf: String(decoding: buffer, as: UTF8.self).unicodeScalars)
                buffer.removeAll(keepingCapacity: true)
            }
        }
        while index < bytes.count {
            let byte = bytes[index]
            index += 1
            if byte == UInt8(ascii: "\"") {
                flush()
                return String(scalars)
            }
            if byte != UInt8(ascii: "\\") {
                buffer.append(byte)
                continue
            }
            guard index < bytes.count else { return nil }
            let escaped = bytes[index]
            index += 1
            switch escaped {
            case UInt8(ascii: "\""): buffer.append(UInt8(ascii: "\""))
            case UInt8(ascii: "\\"): buffer.append(UInt8(ascii: "\\"))
            case UInt8(ascii: "/"): buffer.append(UInt8(ascii: "/"))
            case UInt8(ascii: "b"): buffer.append(0x08)
            case UInt8(ascii: "f"): buffer.append(0x0C)
            case UInt8(ascii: "n"): buffer.append(0x0A)
            case UInt8(ascii: "r"): buffer.append(0x0D)
            case UInt8(ascii: "t"): buffer.append(0x09)
            case UInt8(ascii: "u"):
                guard let code = parseHex4() else { return nil }
                flush()
                if (0xD800...0xDBFF).contains(code), index + 6 <= bytes.count,
                   bytes[index] == UInt8(ascii: "\\"), bytes[index + 1] == UInt8(ascii: "u"),
                   let low = parseHex4(at: index + 2), (0xDC00...0xDFFF).contains(low) {
                    index += 6
                    let combined = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00)
                    scalars.append(Unicode.Scalar(combined)!)
                } else if let scalar = Unicode.Scalar(code) {
                    scalars.append(scalar)
                }
            default:
                return nil
            }
        }
        return nil
    }

    private mutating func parseHex4(at position: Int? = nil) -> UInt32? {
        let start = position ?? index
        guard start + 4 <= bytes.count else { return nil }
        var value: UInt32 = 0
        for offset in 0..<4 {
            guard let digit = hexDigit(bytes[start + offset]) else { return nil }
            value = value << 4 | UInt32(digit)
        }
        if position == nil { index += 4 }
        return value
    }

    private func hexDigit(_ byte: UInt8) -> UInt8? {
        switch byte {
        case UInt8(ascii: "0")...UInt8(ascii: "9"): return byte - UInt8(ascii: "0")
        case UInt8(ascii: "a")...UInt8(ascii: "f"): return byte - UInt8(ascii: "a") + 10
        case UInt8(ascii: "A")...UInt8(ascii: "F"): return byte - UInt8(ascii: "A") + 10
        default: return nil
        }
    }

    private mutating func parseNumber() -> JsonValue? {
        let start = index
        if index < bytes.count, bytes[index] == UInt8(ascii: "-") { index += 1 }
        var isDouble = false
        while index < bytes.count {
            let byte = bytes[index]
            if byte == UInt8(ascii: ".") || byte == UInt8(ascii: "e") || byte == UInt8(ascii: "E")
                || byte == UInt8(ascii: "+") || byte == UInt8(ascii: "-") {
                isDouble = true
                index += 1
            } else if (UInt8(ascii: "0")...UInt8(ascii: "9")).contains(byte) {
                index += 1
            } else {
                break
            }
        }
        guard index > start, let text = String(bytes: bytes[start..<index], encoding: .utf8) else { return nil }
        if !isDouble, let value = Int64(text) { return .int(value) }
        guard let value = Double(text) else { return nil }
        if value == value.rounded(), value.magnitude < 9.007199254740992e15 {
            return .int(Int64(value))
        }
        return .double(value)
    }
}

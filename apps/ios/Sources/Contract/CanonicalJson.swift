import Foundation

/// Deterministic JSON canonicalisation. Byte-for-byte compatible with
/// `engine.crypto.CanonicalJson` (Kotlin) and the Web implementation.
/// See packages/contract/docs/canonical-json.md.
public enum CanonicalJson {

    public static func canonicalize(_ value: Any?) -> String {
        guard let value else { return "null" }
        if value is NSNull { return "null" }
        // Exact-type dispatch: `as Bool` claims `1` and `1.0` on Darwin (see `ExactValue`).
        if let b = ExactValue.bool(value) { return b ? "true" : "false" }
        if let i = ExactValue.int(value) { return String(i) }
        if let d = ExactValue.double(value) { return canonicalizeDouble(d) }
        if let s = ExactValue.string(value) { return quote(s) }
        if let a = value as? [Any?] {
            return "[" + a.map { canonicalize($0) }.joined(separator: ",") + "]"
        }
        if let m = value as? [String: Any?] {
            return canonicalizeMap(m)
        }
        if let number = ExactValue.number(value) {
            switch number {
            case let .bool(b): return b ? "true" : "false"
            case let .int(i): return String(i)
            case let .double(d): return canonicalizeDouble(d)
            }
        }
        fatalError("Unsupported type for canonicalisation: \(type(of: value))")
    }

    private static func canonicalizeMap(_ map: [String: Any?]) -> String {
        let sorted = map.keys.sorted()
        return "{" + sorted.map { key in
            quote(key) + ":" + canonicalize(map[key] ?? nil)
        }.joined(separator: ",") + "}"
    }

    private static func canonicalizeDouble(_ d: Double) -> String {
        if d.isNaN || d.isInfinite { fatalError("Non-finite double") }
        if d == Double(Int64(d)) {
            return String(Int64(d))
        }
        return String(d)
    }

    private static func quote(_ s: String) -> String {
        var out = "\""
        for c in s {
            switch c {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default: out.append(c)
            }
        }
        return out + "\""
    }

    /// Converts a `JSONSerialization` value into the canonicalisation input model
    /// (NSNumber booleans become `Bool`, integral doubles collapse to `Int64`).
    public static func normalize(_ value: Any) -> Any? {
        if value is NSNull { return nil }
        if let num = value as? NSNumber {
            if String(cString: num.objCType) == "c" { return num.boolValue }
            let d = num.doubleValue
            if d == Double(Int64(d)) && abs(d) < 9.007199254740992e15 { return Int64(d) }
            return d
        }
        if let s = value as? String { return s }
        if let arr = value as? [Any] { return arr.map { normalize($0) } }
        if let dict = value as? [String: Any] {
            return dict.mapValues { normalize($0) }
        }
        return value
    }
}

import Foundation

/// Exact dynamic-type dispatch for `Any` values.
///
/// `value as? Bool` is unusable for dispatch on Darwin: an `Any` holding `1.0` or `1` bridges
/// through `NSNumber` and answers `true`, so a numeric tool result would be reported as a Bool
/// (a similarity score of `1.0` arrived as `true`, and canonical JSON rendered `1` as `"true"`,
/// breaking signature parity with Android and the web). Comparing `type(of:)` first keeps the
/// Swift cases distinct on both platforms; `NSNumber` inputs are handled by the caller through
/// `objCType`, which is how a bool is distinguished there.
public enum ExactValue {

    /// `AnyHashable` boxes its base type, and `type(of:)` reports the box, so a tool result map
    /// (`[String: AnyHashable]`) has to be unwrapped before the exact-type checks.
    public static func unwrap(_ value: Any) -> Any {
        guard type(of: value) == AnyHashable.self, let hashable = value as? AnyHashable else {
            return value
        }
        return hashable.base
    }

    public static func bool(_ value: Any) -> Bool? {
        let value = unwrap(value)
        guard type(of: value) == Bool.self else { return nil }
        return value as? Bool
    }

    public static func int(_ value: Any) -> Int64? {
        let value = unwrap(value)
        switch type(of: value) {
        case is Int.Type: return (value as? Int).map(Int64.init)
        case is Int64.Type: return value as? Int64
        case is Int32.Type: return (value as? Int32).map(Int64.init)
        case is UInt.Type: return (value as? UInt).map(Int64.init)
        default: return nil
        }
    }

    public static func double(_ value: Any) -> Double? {
        let value = unwrap(value)
        switch type(of: value) {
        case is Double.Type: return value as? Double
        case is Float.Type: return (value as? Float).map(Double.init)
        default: return nil
        }
    }

    public static func string(_ value: Any) -> String? {
        let value = unwrap(value)
        guard type(of: value) == String.self else { return nil }
        return value as? String
    }

    public static func stringArray(_ value: Any) -> [String]? {
        let value = unwrap(value)
        guard type(of: value) == [String].self else { return nil }
        return value as? [String]
    }

    /// The canonical form of an `NSNumber`, using `objCType` because that is the only place the
    /// bool/number distinction survives (`"c"`/`"B"` is a bool, `"d"`/`"f"` a double).
    public static func number(_ value: Any) -> JsonNumberKind? {
        let value = unwrap(value)
        guard let number = value as? NSNumber, type(of: value) != Bool.self else { return nil }
        switch String(cString: number.objCType) {
        case "c", "B": return .bool(number.boolValue)
        case "d", "f": return .double(number.doubleValue)
        default: return .int(number.int64Value)
        }
    }
}

public enum JsonNumberKind: Equatable {
    case bool(Bool)
    case int(Int64)
    case double(Double)
}

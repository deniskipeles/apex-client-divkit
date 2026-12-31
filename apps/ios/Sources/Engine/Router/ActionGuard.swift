import Foundation

/// A payload-level `when` guard, evaluated when the action is dispatched.
///
/// DivKit evaluates an action's `is_enabled` before it calls the host handler — before the
/// previous action in the same tap chain has run. An action that depends on a value an earlier
/// action produces (a scan that resolves a code, then an append that needs the match) therefore
/// cannot use `is_enabled`: the guard is still its seed value at tap time and the action is
/// dropped. `when` lives in the payload, which the host resolves at dispatch time, so it reads
/// what the previous action just wrote.
///
/// Absent = run. A falsey value (`false`, `""`, `0`, `"false"`, `"0"`) = skip.
/// Mirrors `ActionGuard.kt`.
public enum ActionGuard {
    public static let key = "when"

    /// The payload without its guard, or nil when the action must be skipped.
    public static func gate(_ payload: JsonValue) -> JsonValue? {
        guard case let .object(pairs) = payload else { return payload }
        guard let guardValue = pairs.first(where: { $0.0 == key })?.1 else { return payload }
        guard truthy(guardValue) else { return nil }
        return .object(pairs.filter { $0.0 != key })
    }

    /// Mirrors `truthy` in `packages/pos-ui/src/android-runtime/values.ts`.
    public static func truthy(_ value: JsonValue?) -> Bool {
        switch value {
        case .none, .null:
            return false
        case let .bool(flag):
            return flag
        case let .int(number):
            return number != 0
        case let .double(number):
            return number != 0
        case let .string(text):
            return !text.isEmpty && text.lowercased() != "false" && text != "0"
        case let .array(items):
            return !items.isEmpty
        case .object:
            return true
        }
    }
}

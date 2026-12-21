import Foundation

/// `date://` operations, pure Foundation so they run on Linux and in plain tests.
/// Mirrors `engine.date.DateOps`.
///
/// `pick` is the one op that needs a host dialog (the Android `DatePickerHost`); every op here
/// returns the full output set so a card can bind any of them without extra calls.
public enum DateOps {

    public struct Result: Sendable, Equatable {
        public let status: String
        public let outputs: [String: JsonValue]
        public var ok: Bool { status == "SUCCESS" || status == "PICKED" }
    }

    public static let defaultDate = "yyyy-MM-dd"
    public static let defaultTime = "HH:mm"
    public static let defaultDateTime = "yyyy-MM-dd HH:mm"

    public static func run(
        operation: String,
        options: [String: String],
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        timeZone: TimeZone = .current
    ) -> Result {
        switch operation.lowercased() {
        case "now": return nowResult(options, now: now, fallbackZone: timeZone)
        case "parse": return parseResult(options, fallbackZone: timeZone)
        case "format": return formatResult(options, now: now, fallbackZone: timeZone)
        case "add": return addResult(options, now: now, fallbackZone: timeZone)
        case "diff": return diffResult(options, now: now, fallbackZone: timeZone)
        case "compare": return compareResult(options, now: now, fallbackZone: timeZone)
        default:
            return Result(status: "FAILED", outputs: [
                "status": .string("FAILED"),
                "error": .string("unknown date operation: \(operation)"),
            ])
        }
    }

    // MARK: - Operations

    private static func nowResult(_ options: [String: String], now: Int64, fallbackZone: TimeZone) -> Result {
        let zone = zoneFor(options["tz"], fallback: fallbackZone)
        let at = date(now, zone)
        let pattern = options["format"] ?? defaultDate
        return Result(status: "SUCCESS", outputs: [
            "date": .string(format(at, pattern, zone: zone)),
            "iso": .string(iso(at, zone: zone)),
            "epoch_ms": .int(now),
            "year": .int(Int64(at.year ?? 0)),
            "month": .int(Int64(at.month ?? 0)),
            "day": .int(Int64(at.day ?? 0)),
            "day_of_week": .int(Int64(at.weekday ?? 0)),
            "status": .string("SUCCESS"),
        ])
    }

    private static func parseResult(_ options: [String: String], fallbackZone: TimeZone) -> Result {
        let value = options["value"] ?? ""
        guard let millis = parseValue(value, zone: fallbackZone, inputFormat: options["input_format"]) else {
            return Result(status: "INVALID", outputs: [
                "valid": .bool(false),
                "status": .string("INVALID"),
                "error": .string("cannot parse date: \(value)"),
            ])
        }
        let at = date(millis, fallbackZone)
        return Result(status: "SUCCESS", outputs: [
            "epoch_ms": .int(millis),
            "iso": .string(iso(at, zone: fallbackZone)),
            "valid": .bool(true),
            "year": .int(Int64(at.year ?? 0)),
            "month": .int(Int64(at.month ?? 0)),
            "day": .int(Int64(at.day ?? 0)),
            "status": .string("SUCCESS"),
        ])
    }

    private static func formatResult(_ options: [String: String], now: Int64, fallbackZone: TimeZone) -> Result {
        let millis = parseValue(options["value"] ?? "", zone: fallbackZone, inputFormat: options["input_format"]) ?? now
        let zone = zoneFor(options["tz"], fallback: fallbackZone)
        return Result(status: "SUCCESS", outputs: [
            "date": .string(format(date(millis, zone), options["format"] ?? defaultDate, zone: zone)),
            "epoch_ms": .int(millis),
            "status": .string("SUCCESS"),
        ])
    }

    private static func addResult(_ options: [String: String], now: Int64, fallbackZone: TimeZone) -> Result {
        let millis = parseValue(options["value"] ?? "", zone: fallbackZone, inputFormat: options["input_format"]) ?? now
        var components = DateComponents()
        components.year = intOption(options["years"])
        components.month = intOption(options["months"])
        components.day = intOption(options["days"])
        components.hour = intOption(options["hours"])
        components.minute = intOption(options["minutes"])
        let calendar = calendar(fallbackZone)
        let base = Date(timeIntervalSince1970: Double(millis) / 1000)
        let shifted = calendar.date(byAdding: components, to: base) ?? base
        let shiftedMillis = Int64((shifted.timeIntervalSince1970 * 1000).rounded())
        return Result(status: "SUCCESS", outputs: [
            "date": .string(format(date(shiftedMillis, fallbackZone), options["format"] ?? defaultPattern(options), zone: fallbackZone)),
            "iso": .string(iso(date(shiftedMillis, fallbackZone), zone: fallbackZone)),
            "epoch_ms": .int(shiftedMillis),
            "status": .string("SUCCESS"),
        ])
    }

    private static func diffResult(_ options: [String: String], now: Int64, fallbackZone: TimeZone) -> Result {
        let from = parseValue(options["from"] ?? "", zone: fallbackZone, inputFormat: nil) ?? now
        let to = parseValue(options["to"] ?? "", zone: fallbackZone, inputFormat: nil) ?? now
        let delta = Double(to - from)
        let unit = (options["unit"] ?? "days").lowercased()
        let diff: Double
        switch unit {
        case "seconds": diff = delta / 1000
        case "minutes": diff = delta / 60_000
        case "hours": diff = delta / 3_600_000
        default: diff = delta / 86_400_000
        }
        let days = calendar(fallbackZone).dateComponents(
            [.day],
            from: Date(timeIntervalSince1970: Double(from) / 1000),
            to: Date(timeIntervalSince1970: Double(to) / 1000)
        ).day ?? 0
        return Result(status: "SUCCESS", outputs: [
            "diff": .double(diff),
            "days": .int(Int64(days)),
            "is_past": .bool(to < from),
            "status": .string("SUCCESS"),
        ])
    }

    private static func compareResult(_ options: [String: String], now: Int64, fallbackZone: TimeZone) -> Result {
        let a = parseValue(options["a"] ?? "", zone: fallbackZone, inputFormat: nil) ?? now
        let b = parseValue(options["b"] ?? "", zone: fallbackZone, inputFormat: nil) ?? now
        let relation = a < b ? "BEFORE" : (a > b ? "AFTER" : "EQUAL")
        return Result(status: "SUCCESS", outputs: [
            "relation": .string(relation),
            "is_overdue": .bool(a < b),
            "status": .string("SUCCESS"),
        ])
    }

    // MARK: - Parsing and formatting

    /// Epoch millis, ISO date/time, or `HH:mm` (today) — the formats a card or picker emits.
    public static func parseValue(_ value: String, zone: TimeZone, inputFormat: String? = nil) -> Int64? {
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if let millis = Int64(text) { return millis }

        let patterns = [inputFormat, "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm", "yyyy-MM-dd", "HH:mm"]
            .compactMap { $0 }
        for pattern in patterns {
            if let parsed = parse(text, pattern, zone: zone) { return parsed }
        }
        if let isoDate = isoFormatter([.withInternetDateTime]).date(from: text) {
            return Int64((isoDate.timeIntervalSince1970 * 1000).rounded())
        }
        if let isoDate = isoFormatter([.withInternetDateTime, .withFractionalSeconds]).date(from: text) {
            return Int64((isoDate.timeIntervalSince1970 * 1000).rounded())
        }
        return nil
    }

    private static func parse(_ text: String, _ pattern: String, zone: TimeZone) -> Int64? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = pattern
        guard let parsed = formatter.date(from: text) else { return nil }

        // `HH:mm` carries no date, so it means today in this zone — the same reading the picker
        // produces when a card stores only a time.
        if pattern.contains("H") && !pattern.contains("y") {
            let calendar = calendar(zone)
            let time = calendar.dateComponents([.hour, .minute], from: parsed)
            var today = calendar.dateComponents([.year, .month, .day], from: Date())
            today.hour = time.hour
            today.minute = time.minute
            today.timeZone = zone
            guard let combined = calendar.date(from: today) else { return nil }
            return Int64((combined.timeIntervalSince1970 * 1000).rounded())
        }
        return Int64((parsed.timeIntervalSince1970 * 1000).rounded())
    }

    public static func format(_ components: DateComponents, _ pattern: String, zone: TimeZone) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = pattern
        guard let resolved = calendar(zone).date(from: components) else { return "" }
        return formatter.string(from: resolved)
    }

    /// The picker's default format for a mode, so `pick` and `date_input` agree.
    public static func defaultFormat(mode: String) -> String {
        switch mode.lowercased() {
        case "time": return defaultTime
        case "datetime": return defaultDateTime
        default: return defaultDate
        }
    }

    // MARK: - Helpers

    private static func intOption(_ value: String?) -> Int? {
        guard let value, let parsed = Int(value.trimmingCharacters(in: .whitespaces)) else { return nil }
        return parsed
    }

    private static func defaultPattern(_ options: [String: String]) -> String {
        options["hours"] != nil || options["minutes"] != nil ? defaultDateTime : defaultDate
    }

    static func zoneFor(_ tz: String?, fallback: TimeZone) -> TimeZone {
        guard let tz, !tz.isEmpty, tz.lowercased() != "local" else { return fallback }
        return TimeZone(identifier: tz) ?? fallback
    }

    private static func calendar(_ zone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        calendar.locale = Locale(identifier: "en_US_POSIX")
        return calendar
    }

    static func date(_ millis: Int64, _ zone: TimeZone) -> DateComponents {
        var components = calendar(zone).dateComponents(
            [.year, .month, .day, .hour, .minute, .second, .weekday],
            from: Date(timeIntervalSince1970: Double(millis) / 1000)
        )
        components.timeZone = zone
        return components
    }

    private static func iso(_ components: DateComponents, zone: TimeZone) -> String {
        guard let date = calendar(zone).date(from: components) else { return "" }
        return isoFormatter([.withInternetDateTime]).string(from: date)
    }

    private static func isoFormatter(_ options: ISO8601DateFormatter.Options) -> ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = options
        formatter.timeZone = TimeZone(identifier: "UTC")
        return formatter
    }
}

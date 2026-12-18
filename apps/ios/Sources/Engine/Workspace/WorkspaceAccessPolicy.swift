import Foundation

/// What a workspace's `access` block says about this install, right now.
public enum WorkspaceAccessStatus: Sendable, Equatable {
    /// No licence block, or a licence that still holds. `expiresAt` is nil when permanent.
    case granted(expiresAt: Int64?)
    case expired(expiresAt: Int64)
    /// `pinnedAppIds` is non-empty and does not contain this install's app id.
    case wrongDevice(expected: [String], actual: String?)
    case unreadable(reason: String)

    public var isGranted: Bool {
        if case .granted = self { return true }
        return false
    }
}

/// Offline licence check for the `access` block in `workspace.json`.
///
/// A workspace is data, so its licence is data too: the gateway stamps `issuedAt`/`ttlDays`/
/// `pinnedAppIds` into the manifest, the handset evaluates it with no network, and a bundle
/// without an `access` block stays open and permanent. Expiry is compared against a monotonic
/// watermark, so moving the device clock backwards cannot revive an expired key.
public enum WorkspaceAccessPolicy {

    public static func evaluate(
        manifest: JsonValue,
        appId: String?,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        watermark: Int64 = 0
    ) -> WorkspaceAccessStatus {
        guard let access = manifest["access"], access.objectPairs != nil else {
            return .granted(expiresAt: nil)
        }

        let pinned = (access["pinnedAppIds"]?.arrayValue ?? [])
            .compactMap { $0.stringOrNull }
            .filter { !$0.isEmpty }
        if !pinned.isEmpty {
            let actual = appId?.trimmingCharacters(in: .whitespacesAndNewlines)
            if actual == nil || actual!.isEmpty || !pinned.contains(where: { $0.caseInsensitiveCompare(actual!) == .orderedSame }) {
                return .wrongDevice(expected: pinned, actual: appId)
            }
        }

        guard let expiresAt = expiry(access: access) else {
            return .granted(expiresAt: nil)
        }
        let effectiveNow = max(now, watermark)
        return effectiveNow >= expiresAt ? .expired(expiresAt: expiresAt) : .granted(expiresAt: expiresAt)
    }

    /// Absolute expiry from `expiresAt`, else `issuedAt + ttlDays|ttlHours`; nil = never.
    public static func expiry(access: JsonValue) -> Int64? {
        if let absolute = parseInstant(access["expiresAt"]) { return absolute }
        guard let issuedAt = parseInstant(access["issuedAt"]) else { return nil }
        let days = access["ttlDays"]?.intOrNull ?? 0
        let hours = access["ttlHours"]?.intOrNull ?? 0
        if days > 0 { return issuedAt + days * 86_400_000 }
        if hours > 0 { return issuedAt + hours * 3_600_000 }
        return nil
    }

    /// Epoch milliseconds (or seconds), or an ISO-8601 instant (`2026-01-31T00:00:00Z`,
    /// `2026-01-31`, `2026-01-31T00:00:00+03:00`).
    public static func parseInstant(_ element: JsonValue?) -> Int64? {
        // A JSON number is epoch milliseconds, the unit `expiresAt` is minted in. Strings may
        // carry seconds, milliseconds or an ISO-8601 instant.
        switch element {
        case let .int(millis): return millis
        case let .double(millis): return Int64(millis)
        default: break
        }
        guard let raw = element?.stringOrNull?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        if let number = Int64(raw) {
            return number < 100_000_000_000 ? number * 1000 : number
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        if let date = formatter.date(from: raw) {
            return Int64(date.timeIntervalSince1970 * 1000)
        }
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: raw) {
            return Int64(date.timeIntervalSince1970 * 1000)
        }
        let dateOnly = DateFormatter()
        dateOnly.calendar = Calendar(identifier: .gregorian)
        dateOnly.locale = Locale(identifier: "en_US_POSIX")
        dateOnly.timeZone = TimeZone(secondsFromGMT: 0)
        dateOnly.dateFormat = "yyyy-MM-dd"
        if let date = dateOnly.date(from: raw) {
            return Int64(date.timeIntervalSince1970 * 1000)
        }
        return nil
    }

    /// One-line human summary used by the access page and the launcher badge.
    public static func describe(_ status: WorkspaceAccessStatus) -> String {
        switch status {
        case let .granted(expiresAt):
            return expiresAt.map { "Valid until \(formatDate($0))" } ?? "Permanent licence"
        case let .expired(expiresAt):
            return "Expired \(formatDate(expiresAt))"
        case .wrongDevice:
            return "Not licensed for this device"
        case .unreadable:
            return "Licence unreadable"
        }
    }

    public static func formatDate(_ epochMillis: Int64) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date(timeIntervalSince1970: Double(epochMillis) / 1000))
    }

    /// The newest wall-clock time this install has ever seen.
    ///
    /// A licence is compared against this rather than the raw clock: clearing the date or
    /// rolling it back leaves the watermark where it was, so an expired workspace stays expired.
    public static func watermark(
        store: UserDefaults = .standard,
        key: String = "apex.workspace.access.clockWatermark",
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) -> Int64 {
        let stored = Int64(store.double(forKey: key))
        let effective = max(stored, now)
        if effective != stored { store.set(Double(effective), forKey: key) }
        return effective
    }
}

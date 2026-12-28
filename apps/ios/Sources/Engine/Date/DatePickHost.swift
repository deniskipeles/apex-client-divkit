import Foundation

/// The native date/time dialog `date://pick` drives.
///
/// Mirrors Android's `com.example.date.DatePickerHost`: the router parses the request and owns
/// the variable write, the host owns the dialog and the clock. A build with no host installed
/// answers "needs a host date picker" instead of picking something for the operator — every
/// `date_input` block on a card dispatches `date://pick`, so without this the field was inert.
public final class DatePickHost: @unchecked Sendable {
    public struct Request: Sendable {
        public let mode: String
        public let initialMillis: Int64?
        public let minMillis: Int64?
        public let maxMillis: Int64?

        public init(mode: String, initialMillis: Int64? = nil, minMillis: Int64? = nil, maxMillis: Int64? = nil) {
            self.mode = mode
            self.initialMillis = initialMillis
            self.minMillis = minMillis
            self.maxMillis = maxMillis
        }
    }

    public struct Picked: Sendable {
        public let epochMillis: Int64
        public var cancelled: Bool { epochMillis == 0 }

        public init(epochMillis: Int64) {
            self.epochMillis = epochMillis
        }

        public static let cancelled = Picked(epochMillis: 0)
    }

    public static let shared = DatePickHost()

    private let lock = NSLock()
    private var handler: ((Request) async -> Picked)?

    /// Installed by the app (and by tests) so the router can present the platform dialog.
    public var pick: ((Request) async -> Picked)? {
        get {
            lock.lock()
            defer { lock.unlock() }
            return handler
        }
        set {
            lock.lock()
            handler = newValue
            lock.unlock()
        }
    }

    public var isInstalled: Bool { pick != nil }

    public func reset() { pick = nil }

    public static func zone() -> TimeZone { .current }
}

import Foundation

/// In-memory result cache in front of the tenant SQLite database. Mirrors
/// `engine.db.query.QueryResultCache`.
///
/// The workspace journal is not WAL: every write is durable in the main database, so a read is
/// answered from here until the next write invalidates the workspace's entries. Keys are the
/// compiled SQL plus its bound parameters, so two cards that build the same query share one
/// entry.
public final class QueryResultCache {
    public static let maxEntries = 512

    public struct Stats: Sendable, Equatable {
        public let hits: Int
        public let misses: Int
        public let size: Int
        public init(hits: Int, misses: Int, size: Int) {
            self.hits = hits
            self.misses = misses
            self.size = size
        }
    }

    private let lock = NSLock()
    /// Insertion order doubles as recency: a hit re-inserts its key at the end.
    private var entries: [String: [[String: JsonValue]]] = [:]
    private var order: [String] = []
    private var hits = 0
    private var misses = 0

    public init() {}

    public static func key(workspaceId: String, sql: String, params: [JsonValue] = []) -> String {
        var key = "\(workspaceId)\u{0}\(sql)"
        for param in params { key += "\u{0}\(param.serialized)" }
        return key
    }

    public func get(_ key: String) -> [[String: JsonValue]]? {
        lock.lock()
        defer { lock.unlock() }
        guard let rows = entries[key] else {
            misses += 1
            return nil
        }
        hits += 1
        order.removeAll { $0 == key }
        order.append(key)
        return rows
    }

    public func put(_ key: String, rows: [[String: JsonValue]]) {
        lock.lock()
        defer { lock.unlock() }
        if entries[key] == nil { order.append(key) }
        entries[key] = rows
        while order.count > QueryResultCache.maxEntries {
            let oldest = order.removeFirst()
            entries.removeValue(forKey: oldest)
        }
    }

    public func invalidate(workspaceId: String) {
        lock.lock()
        defer { lock.unlock() }
        let prefix = "\(workspaceId)\u{0}"
        for key in order where key.hasPrefix(prefix) { entries.removeValue(forKey: key) }
        order.removeAll { $0.hasPrefix(prefix) }
    }

    public func clear() {
        lock.lock()
        defer { lock.unlock() }
        entries.removeAll()
        order.removeAll()
        hits = 0
        misses = 0
    }

    public func stats() -> Stats {
        lock.lock()
        defer { lock.unlock() }
        return Stats(hits: hits, misses: misses, size: entries.count)
    }
}

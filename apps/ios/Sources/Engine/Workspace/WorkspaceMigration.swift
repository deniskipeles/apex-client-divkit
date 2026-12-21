import Foundation

/// Data-driven workspace migration. Mirrors `engine.workspace.WorkspaceMigration`.
///
/// A workspace declares where its data may come from in `workspace.json`:
///
/// ```json
/// "migration": {
///   "from": ["owner_pos"],
///   "mode": "once_if_empty",
///   "replace_seeds": true,
///   "copy_files": true,
///   "retire_source": "keep",
///   "collection_map": { "inventory": "inventory" },
///   "field_map": { "inventory": { "old_col": "new_col" } },
///   "defaults": { "inventory": { "tax_code": "VAT16" } }
/// }
/// ```
///
/// The engine stays domain-neutral: every noun in that block is workspace data. Rows are copied
/// by collection *name* (never by the source's numeric `collection_id`), sandbox paths are
/// rewritten, and the whole copy runs in one transaction so a failed constraint leaves the
/// source untouched and the target empty.
public enum WorkspaceMigration {

    public static let auditTable = "_workspace_migrations"
    public static let modeOnceIfEmpty = "once_if_empty"

    public struct Config: Sendable, Equatable {
        public let from: [String]
        public let mode: String
        public let replaceSeeds: Bool
        public let copyFiles: Bool
        public let retireSource: String
        /// target collection name -> source collection name.
        public let collectionMap: [String: String]
        /// target collection name -> old field -> new field.
        public let fieldMap: [String: [String: String]]
        /// target collection name -> field -> value used when the field is missing or null.
        public let defaults: [String: [String: JsonValue]]

        public init(
            from: [String],
            mode: String = WorkspaceMigration.modeOnceIfEmpty,
            replaceSeeds: Bool = true,
            copyFiles: Bool = true,
            retireSource: String = "keep",
            collectionMap: [String: String] = [:],
            fieldMap: [String: [String: String]] = [:],
            defaults: [String: [String: JsonValue]] = [:]
        ) {
            self.from = from
            self.mode = mode
            self.replaceSeeds = replaceSeeds
            self.copyFiles = copyFiles
            self.retireSource = retireSource
            self.collectionMap = collectionMap
            self.fieldMap = fieldMap
            self.defaults = defaults
        }

        public static func parse(_ raw: JsonValue?) -> Config? {
            guard let raw, raw.objectPairs != nil else { return nil }
            let from = (raw["from"]?.arrayValue ?? [])
                .compactMap { $0.stringOrNull?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            guard !from.isEmpty else { return nil }

            var collectionMap: [String: String] = [:]
            for (target, source) in raw["collection_map"]?.objectPairs ?? [] {
                if let name = source.stringOrNull { collectionMap[target] = name }
            }
            var fieldMap: [String: [String: String]] = [:]
            for (target, value) in raw["field_map"]?.objectPairs ?? [] {
                guard value.objectPairs != nil else { continue }
                var renames: [String: String] = [:]
                for (old, new) in value.objectPairs ?? [] {
                    if let name = new.stringOrNull { renames[old] = name }
                }
                fieldMap[target] = renames
            }
            var defaults: [String: [String: JsonValue]] = [:]
            for (target, value) in raw["defaults"]?.objectPairs ?? [] {
                guard value.objectPairs != nil else { continue }
                defaults[target] = value.asDictionary
            }
            return Config(
                from: from,
                mode: text(raw, "mode") ?? modeOnceIfEmpty,
                replaceSeeds: raw["replace_seeds"]?.boolOrNull ?? true,
                copyFiles: raw["copy_files"]?.boolOrNull ?? true,
                retireSource: text(raw, "retire_source") ?? "keep",
                collectionMap: collectionMap,
                fieldMap: fieldMap,
                defaults: defaults
            )
        }

        private static func text(_ doc: JsonValue, _ key: String) -> String? {
            guard let value = doc[key]?.stringOrNull, !value.isEmpty else { return nil }
            return value
        }
    }

    public struct Outcome: Sendable, Equatable {
        public let sourceId: String
        public let targetId: String
        public let recordCounts: [String: Int]
        public let retireSource: String
        public init(sourceId: String, targetId: String, recordCounts: [String: Int], retireSource: String) {
            self.sourceId = sourceId
            self.targetId = targetId
            self.recordCounts = recordCounts
            self.retireSource = retireSource
        }
    }

    public struct SourceRow: Sendable, Equatable {
        public let id: String
        public let data: JsonValue
        public let created: String
        public let updated: String
        public init(id: String, data: JsonValue, created: String, updated: String) {
            self.id = id
            self.data = data
            self.created = created
            self.updated = updated
        }
    }

    /// The first configured source whose database exists on this device.
    public static func firstAvailableSource(_ raw: JsonValue?, databaseExists: (String) -> Bool) -> String? {
        guard let config = Config.parse(raw) else { return nil }
        return config.from.first { !$0.isEmpty && databaseExists($0) }
    }

    /// True when the target is empty and has no audit row for either endpoint. Once a migration
    /// has run, later updates to the target workspace only sync schema/seed; they never re-copy.
    public static func shouldRun(
        target: WorkspaceDatabase,
        config: Config,
        targetId: String,
        sourceId: String
    ) -> Bool {
        guard config.mode == modeOnceIfEmpty else { return false }
        ensureAuditTable(target)
        if hasAuditRow(target, sourceId: sourceId, targetId: targetId) { return false }
        return targetRecordCount(target) == 0
    }

    public static func run(
        target: WorkspaceDatabase,
        targetId: String,
        targetCollections: [JsonValue],
        config: Config,
        sourceId: String,
        source: WorkspaceDatabase,
        filesDir: URL,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> Outcome {
        let sourceEngine = ApexKitDatabaseEngine(driver: source.driver)
        var rowsByCollection: [String: [SourceRow]] = [:]
        for collection in targetCollections {
            guard let targetName = collection["name"]?.stringOrNull else { continue }
            let sourceName = config.collectionMap[targetName] ?? targetName
            guard let sourceCollection = sourceEngine.getCollection(sourceName) else { continue }
            rowsByCollection[sourceName] = readRows(source, collectionId: sourceCollection.id)
        }
        let outcome = try copyInto(
            target: target,
            targetId: targetId,
            targetCollections: targetCollections,
            config: config,
            sourceId: sourceId,
            rowsByCollection: rowsByCollection,
            filesDir: filesDir,
            now: now
        )
        if config.copyFiles { copySandboxFiles(filesDir, sourceId: sourceId, targetId: targetId) }
        return outcome
    }

    /// The shared copy step for a live source database and a cross-device snapshot. Rows are
    /// keyed by their source collection name; the transform, seed ordering, audit row and
    /// id-sequence sync are identical for both inputs.
    public static func copyInto(
        target: WorkspaceDatabase,
        targetId: String,
        targetCollections: [JsonValue],
        config: Config,
        sourceId: String,
        rowsByCollection: [String: [SourceRow]],
        filesDir: URL,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> Outcome {
        ensureAuditTable(target)
        let targetEngine = ApexKitDatabaseEngine(driver: target.driver)

        // Strip every seed while copying. Seeding first would allocate numeric ids that collide
        // with the source's numeric ids; seeds for collections with no source rows are inserted
        // after the copy and after `_record_id_sequence` has been advanced.
        let importCollections = config.replaceSeeds
            ? targetCollections.map { collection in
                JsonValue.object((collection.objectPairs ?? []).filter { $0.0 != "seed" })
            }
            : targetCollections

        var counts: [String: Int] = [:]
        target.driver.beginTransaction()
        do {
            _ = try targetEngine.importTenantSchemaJson(
                JsonValue.object([("collections", .array(importCollections))]).serialized
            )

            for collection in targetCollections {
                guard let targetName = collection["name"]?.stringOrNull else { continue }
                let sourceName = config.collectionMap[targetName] ?? targetName
                guard targetEngine.getCollection(targetName) != nil else { continue }
                let rows = rowsByCollection[sourceName] ?? rowsByCollection[targetName] ?? []
                for row in rows {
                    let data = transform(
                        data: row.data,
                        config: config,
                        targetName: targetName,
                        sourceId: sourceId,
                        targetId: targetId
                    )
                    _ = try targetEngine.importRecord(
                        collectionName: targetName,
                        id: row.id,
                        data: data,
                        created: row.created,
                        updated: row.updated
                    )
                }
                counts[targetName] = rows.count
            }

            syncRecordIdSequence(target)

            if config.replaceSeeds {
                for collection in targetCollections {
                    guard let name = collection["name"]?.stringOrNull else { continue }
                    if (counts[name] ?? 0) > 0 { continue }
                    guard let seeds = collection["seed"]?.arrayValue else { continue }
                    for seed in seeds where seed.objectPairs != nil {
                        if let seedId = seed["id"]?.stringOrNull, targetEngine.hasRecord(seedId) { continue }
                        _ = try targetEngine.insertRecord(name, data: seed)
                    }
                }
            }

            insertAuditRow(target, sourceId: sourceId, targetId: targetId, now: now, counts: counts)
            target.driver.setTransactionSuccessful()
        } catch {
            target.driver.endTransaction()
            throw error
        }
        target.driver.endTransaction()

        try? targetEngine.ensureIndexes(targetEngine.listCollections())
        migrateOfflineCache(filesDir, sourceId: sourceId, targetId: targetId)
        return Outcome(sourceId: sourceId, targetId: targetId, recordCounts: counts, retireSource: config.retireSource)
    }

    public static func readRows(_ source: WorkspaceDatabase, collectionId: Int64) -> [SourceRow] {
        var rows: [SourceRow] = []
        let cursor = source.driver.executeQuery(
            identifier: nil,
            sql: "SELECT id, data, created, updated FROM records WHERE collection_id = ? ORDER BY id ASC",
            parameters: 1
        ) { st in st.bindLong(index: 0, long: collectionId) }
        while cursor.next() {
            guard let id = cursor.getString(index: 0) else { continue }
            let raw = cursor.getString(index: 1) ?? "{}"
            rows.append(SourceRow(
                id: id,
                data: JsonValue.parse(raw) ?? .object([]),
                created: cursor.getString(index: 2) ?? "",
                updated: cursor.getString(index: 3) ?? ""
            ))
        }
        return rows
    }

    static func transform(
        data: JsonValue,
        config: Config,
        targetName: String,
        sourceId: String,
        targetId: String
    ) -> JsonValue {
        let renames = config.fieldMap[targetName] ?? [:]
        var renamed: [(String, JsonValue)] = []
        var seen = Set<String>()
        for (key, value) in data.objectPairs ?? [] {
            let newKey = renames[key] ?? key
            guard seen.insert(newKey).inserted else { continue }
            renamed.append((newKey, value))
        }
        for (key, value) in (config.defaults[targetName] ?? [:]).sorted(by: { $0.key < $1.key }) {
            if let existing = renamed.first(where: { $0.0 == key })?.1, !existing.isNull { continue }
            renamed.removeAll { $0.0 == key }
            renamed.append((key, value))
        }
        return .object(renamed.map { ($0.0, rewritePaths($0.1, sourceId: sourceId, targetId: targetId)) })
    }

    /// Rewrites `workspaces/<source>/` inside every string, including packed JSON payloads.
    static func rewritePaths(_ value: JsonValue, sourceId: String, targetId: String) -> JsonValue {
        let needle = "workspaces/\(sourceId)/"
        let replacement = "workspaces/\(targetId)/"
        switch value {
        case let .string(text):
            return .string(text.replacingOccurrences(of: needle, with: replacement))
        case let .array(items):
            return .array(items.map { rewritePaths($0, sourceId: sourceId, targetId: targetId) })
        case let .object(pairs):
            return .object(pairs.map { ($0.0, rewritePaths($0.1, sourceId: sourceId, targetId: targetId)) })
        default:
            return value
        }
    }

    static func syncRecordIdSequence(_ target: WorkspaceDatabase) {
        let cursor = target.driver.executeQuery(
            identifier: nil,
            sql: """
                SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0) FROM records
                WHERE id GLOB '[0-9]*' AND id NOT GLOB '*[^0-9]*'
                """,
            parameters: 0,
            binders: nil
        )
        let maxNumeric = cursor.next() ? (cursor.getLong(index: 0) ?? 0) : 0
        guard maxNumeric > 0 else { return }
        target.driver.executeUpdate(
            identifier: nil,
            sql: "INSERT OR IGNORE INTO _record_id_sequence (id) VALUES (?)",
            parameters: 1
        ) { st in st.bindLong(index: 0, long: maxNumeric) }
    }

    static func copySandboxFiles(_ filesDir: URL, sourceId: String, targetId: String) {
        let fm = FileManager.default
        let sourceDir = filesDir.appendingPathComponent("workspaces/\(sourceId)", isDirectory: true)
        let targetDir = filesDir.appendingPathComponent("workspaces/\(targetId)", isDirectory: true)
        guard let walker = fm.enumerator(at: sourceDir, includingPropertiesForKeys: [.isDirectoryKey]) else { return }
        for case let entry as URL in walker {
            let relative = entry.path.hasPrefix(sourceDir.path + "/")
                ? String(entry.path.dropFirst(sourceDir.path.count + 1))
                : entry.lastPathComponent
            guard !relative.isEmpty else { continue }
            let destination = targetDir.appendingPathComponent(relative)
            let isDirectory = (try? entry.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
            if isDirectory {
                try? fm.createDirectory(at: destination, withIntermediateDirectories: true)
            } else if !fm.fileExists(atPath: destination.path) {
                try? fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? fm.copyItem(at: entry, to: destination)
            }
        }
    }

    static func migrateOfflineCache(_ filesDir: URL, sourceId: String, targetId: String) {
        let fm = FileManager.default
        let source = filesDir.appendingPathComponent("offline_cache/\(sourceId).json")
        let target = filesDir.appendingPathComponent("offline_cache/\(targetId).json")
        guard fm.fileExists(atPath: source.path), !fm.fileExists(atPath: target.path) else { return }
        try? fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? fm.copyItem(at: source, to: target)
    }

    static func ensureAuditTable(_ target: WorkspaceDatabase) {
        target.driver.executeUpdate(
            identifier: nil,
            sql: """
                CREATE TABLE IF NOT EXISTS \(auditTable) (
                    source_id     TEXT PRIMARY KEY,
                    target_id     TEXT NOT NULL,
                    migrated_at   INTEGER NOT NULL,
                    record_counts TEXT NOT NULL
                )
                """,
            parameters: 0,
            binders: nil
        )
    }

    static func hasAuditRow(_ target: WorkspaceDatabase, sourceId: String, targetId: String) -> Bool {
        let cursor = target.driver.executeQuery(
            identifier: nil,
            sql: "SELECT 1 FROM \(auditTable) WHERE source_id = ? OR target_id = ? LIMIT 1",
            parameters: 2
        ) { st in
            st.bindString(index: 0, string: sourceId)
            st.bindString(index: 1, string: targetId)
        }
        return cursor.next()
    }

    static func insertAuditRow(
        _ target: WorkspaceDatabase,
        sourceId: String,
        targetId: String,
        now: Int64,
        counts: [String: Int]
    ) {
        let countsJson = JsonValue.object(counts.sorted { $0.key < $1.key }.map { ($0.key, .int(Int64($0.value))) }).serialized
        target.driver.executeUpdate(
            identifier: nil,
            sql: """
                INSERT OR REPLACE INTO \(auditTable) (source_id, target_id, migrated_at, record_counts)
                VALUES (?, ?, ?, ?)
                """,
            parameters: 4
        ) { st in
            st.bindString(index: 0, string: sourceId)
            st.bindString(index: 1, string: targetId)
            st.bindLong(index: 2, long: now)
            st.bindString(index: 3, string: countsJson)
        }
    }

    static func targetRecordCount(_ target: WorkspaceDatabase) -> Int {
        let cursor = target.driver.executeQuery(
            identifier: nil,
            sql: "SELECT COUNT(*) FROM records",
            parameters: 0,
            binders: nil
        )
        return cursor.next() ? Int(cursor.getLong(index: 0) ?? 0) : 0
    }
}

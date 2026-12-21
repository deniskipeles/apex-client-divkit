import Foundation

/// A portable data snapshot for moving a workspace to another device. Mirrors
/// `engine.workspace.WorkspaceDataSnapshot`.
///
/// The target workspace is installed first (QR, gateway or peer share), then this snapshot is
/// imported through the same transform as an on-device migration. The payload is sealed with the
/// workspace key, so it is an `APXW` blob and can travel inside the existing transfer channel.
public enum WorkspaceDataSnapshot {

    public static let format = "apex.workspace.data/1"

    public static func export(
        sourceId: String,
        db: WorkspaceDatabase,
        filesDir: URL,
        key: [UInt8],
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> Data {
        let engine = ApexKitDatabaseEngine(driver: db.driver)
        var collections: [(String, JsonValue)] = []
        for collection in engine.listCollections() {
            let rows = WorkspaceMigration.readRows(db, collectionId: collection.id).map { row in
                JsonValue.object([
                    ("id", .string(row.id)),
                    ("data", row.data),
                    ("created", .string(row.created)),
                    ("updated", .string(row.updated)),
                ])
            }
            collections.append((collection.name, .array(rows)))
        }

        var files: [(String, JsonValue)] = []
        let sourceDir = filesDir.appendingPathComponent("workspaces/\(sourceId)", isDirectory: true)
        if let walker = FileManager.default.enumerator(at: sourceDir, includingPropertiesForKeys: [.isDirectoryKey]) {
            for case let entry as URL in walker {
                let isDirectory = (try? entry.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
                guard !isDirectory else { continue }
                let relative = entry.path.hasPrefix(sourceDir.path + "/")
                    ? String(entry.path.dropFirst(sourceDir.path.count + 1))
                    : entry.lastPathComponent
                guard let bytes = try? Data(contentsOf: entry) else { continue }
                files.append((relative, .string(bytes.base64EncodedString())))
            }
        }
        files.sort { $0.0 < $1.0 }

        let payload = JsonValue.object([
            ("format", .string(format)),
            ("sourceId", .string(sourceId)),
            ("exportedAt", .int(now)),
            ("collections", .object(collections)),
            ("files", .object(files)),
        ])
        return try WorkspaceCipher.encrypt(Data(payload.serialized.utf8), key: key)
    }

    public static func importData(
        _ bytes: Data,
        key: [UInt8],
        target: WorkspaceDatabase,
        targetId: String,
        targetCollections: [JsonValue],
        config: WorkspaceMigration.Config,
        filesDir: URL,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> WorkspaceMigration.Outcome {
        let text = try WorkspaceCipher.openBundle(bytes, key: key)
        guard let snapshot = JsonValue.parse(text), snapshot.objectPairs != nil else {
            throw SnapshotError("snapshot is not a JSON object")
        }
        guard snapshot["format"]?.stringOrNull == format else {
            throw SnapshotError("unsupported data snapshot format: \(snapshot["format"]?.stringOrNull ?? "nil")")
        }
        let sourceId = snapshot["sourceId"]?.stringOrNull ?? "snapshot"

        var rows: [String: [WorkspaceMigration.SourceRow]] = [:]
        for (name, value) in snapshot["collections"]?.objectPairs ?? [] {
            rows[name] = (value.arrayValue ?? []).compactMap { element in
                guard let id = element["id"]?.stringOrNull else { return nil }
                return WorkspaceMigration.SourceRow(
                    id: id,
                    data: element["data"].flatMap { $0.objectPairs != nil ? $0 : nil } ?? .object([]),
                    created: element["created"]?.stringOrNull ?? "",
                    updated: element["updated"]?.stringOrNull ?? ""
                )
            }
        }

        let outcome = try WorkspaceMigration.copyInto(
            target: target,
            targetId: targetId,
            targetCollections: targetCollections,
            config: config,
            sourceId: sourceId,
            rowsByCollection: rows,
            filesDir: filesDir,
            now: now
        )
        if config.copyFiles {
            writeFiles(snapshot["files"], filesDir: filesDir, targetId: targetId)
        }
        return outcome
    }

    /// Sandbox files travel as base64. An entry that would land outside the target's sandbox
    /// (an absolute path, `..`, a symlinked directory) is skipped rather than written.
    static func writeFiles(_ files: JsonValue?, filesDir: URL, targetId: String) {
        guard let files else { return }
        let fm = FileManager.default
        let root = filesDir.appendingPathComponent("workspaces/\(targetId)", isDirectory: true).standardizedFileURL
        try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        for (relative, value) in files.objectPairs ?? [] {
            guard let encoded = value.stringOrNull, let bytes = Data(base64Encoded: encoded) else { continue }
            guard !relative.hasPrefix("/"), !relative.split(separator: "/").contains("..") else { continue }
            let destination = root.appendingPathComponent(relative).standardizedFileURL
            guard destination.path.hasPrefix(root.path + "/") else { continue }
            guard !fm.fileExists(atPath: destination.path) else { continue }
            try? fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? bytes.write(to: destination)
        }
    }

    public struct SnapshotError: Error, CustomStringConvertible, Equatable {
        public let message: String
        public init(_ message: String) { self.message = message }
        public var description: String { message }
    }
}

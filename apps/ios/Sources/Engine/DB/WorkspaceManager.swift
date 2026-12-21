import Foundation

public struct WorkspaceManagerError: Error, CustomStringConvertible, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var description: String { message }
}

/// Opens and caches per-workspace databases. Mirrors `engine.db.WorkspaceManager`.
public final class WorkspaceManager {
    private let idRegex = try! NSRegularExpression(pattern: "^[a-zA-Z0-9_-]{1,64}$")
    private var openDrivers: [String: SqlDriver] = [:]
    private let lock = NSRecursiveLock()
    private let rootDir: String
    private let useMemory: Bool

    /// Creates a manager that stores each workspace in its own SQLite file under `rootDir`.
    /// Pass `useMemory: true` for tests so no files are written.
    public init(rootDir: String, useMemory: Bool = false) {
        self.rootDir = rootDir
        self.useMemory = useMemory
        try? FileManager.default.createDirectory(atPath: rootDir, withIntermediateDirectories: true)
    }

    public func validateWorkspaceId(_ id: String) {
        let range = NSRange(id.startIndex..<id.endIndex, in: id)
        precondition(idRegex.firstMatch(in: id, range: range) != nil, "Invalid workspaceId: \(id)")
    }

    private func databasePath(_ workspaceId: String) -> String {
        useMemory ? ":memory:" : "\(rootDir)/workspace_\(workspaceId).db"
    }

    public func getDriver(_ workspaceId: String) -> SqlDriver {
        validateWorkspaceId(workspaceId)
        lock.lock(); defer { lock.unlock() }
        if let existing = openDrivers[workspaceId] { return existing }
        let driver = DirectSqliteDriver(schema: WorkspaceDatabase.Schema(), path: databasePath(workspaceId))
        openDrivers[workspaceId] = driver
        return driver
    }

    public func useDatabase<T>(_ workspaceId: String, _ block: (WorkspaceDatabase) throws -> T) rethrows -> T {
        try block(WorkspaceDatabase(driver: getDriver(workspaceId)))
    }

    public func useEngine<T>(_ workspaceId: String, _ block: (ApexKitDatabaseEngine) throws -> T) rethrows -> T {
        try block(ApexKitDatabaseEngine(driver: getDriver(workspaceId)))
    }

    public func deleteWorkspace(_ workspaceId: String) {
        validateWorkspaceId(workspaceId)
        lock.lock(); defer { lock.unlock() }
        openDrivers.removeValue(forKey: workspaceId)?.close()
        if !useMemory {
            try? FileManager.default.removeItem(atPath: databasePath(workspaceId))
        }
    }

    /// True when this workspace already has a database file, which is how a migration resolves
    /// the first configured source that exists on the device.
    public func hasDatabase(_ workspaceId: String) -> Bool {
        validateWorkspaceId(workspaceId)
        guard !useMemory else { return openDrivers[workspaceId] != nil }
        return FileManager.default.fileExists(atPath: databasePath(workspaceId))
    }

    /// Where this workspace's database lives. `:memory:` workspaces have no file, so the
    /// caller is handed a path that simply does not exist.
    public func databaseURL(_ workspaceId: String) -> URL {
        validateWorkspaceId(workspaceId)
        return URL(fileURLWithPath: databasePath(workspaceId))
    }

    /// Snapshots the live database with `VACUUM INTO`, which cannot produce a torn file even
    /// while a card action writes through the same connection.
    public func vacuumInto(_ workspaceId: String, destination: URL) throws {
        validateWorkspaceId(workspaceId)
        let driver = getDriver(workspaceId)
        let path = destination.path.replacingOccurrences(of: "'", with: "''")
        let created = driver.executeUpdate(
            identifier: nil,
            sql: "VACUUM INTO '\(path)'",
            parameters: 0,
            binders: nil
        )
        if let error = driver.lastErrorMessage(), created == 0 {
            throw WorkspaceManagerError("VACUUM INTO failed: \(error)")
        }
    }

    /// Atomically swaps a workspace's database, sandbox, offline cache and applied update for a
    /// restored copy. The live driver is closed first, the old files move to
    /// `files/restore_bak/<id>/`, and any failure puts them back — a bad archive never empties
    /// a workspace.
    ///
    /// `prepare` runs against the freshly installed database before it is reopened, which is
    /// where the caller rewrites `filesDir` paths that point at another device's profile.
    public func replaceFromBackup(
        workspaceId: String,
        database: URL,
        sandbox: URL?,
        offlineCache: URL?,
        updateDir: URL?,
        filesDir: URL,
        prepare: (SqlDriver) throws -> Void
    ) throws {
        validateWorkspaceId(workspaceId)
        let fm = FileManager.default
        let liveDb = databaseURL(workspaceId)
        let liveSandbox = filesDir.appendingPathComponent("workspaces/\(workspaceId)", isDirectory: true)
        let liveOffline = filesDir.appendingPathComponent("offline_cache/\(workspaceId).json")
        let liveUpdate = WorkspaceUpdate.folder(workspaceId, filesDir: filesDir)
        let rollback = filesDir.appendingPathComponent("restore_bak/\(workspaceId)", isDirectory: true)

        lock.lock()
        openDrivers.removeValue(forKey: workspaceId)?.close()
        lock.unlock()

        try? fm.removeItem(at: rollback)
        try fm.createDirectory(at: rollback, withIntermediateDirectories: true)
        do {
            try moveIfExists(liveDb, to: rollback.appendingPathComponent("workspace.db"))
            try moveIfExists(liveSandbox, to: rollback.appendingPathComponent("sandbox"))
            try moveIfExists(liveOffline, to: rollback.appendingPathComponent("offline.json"))
            try moveIfExists(liveUpdate, to: rollback.appendingPathComponent("update"))

            try fm.createDirectory(at: liveDb.deletingLastPathComponent(), withIntermediateDirectories: true)
            try fm.copyItem(at: database, to: liveDb)
            if let sandbox { try copyTree(sandbox, to: liveSandbox) }
            if let offlineCache {
                try fm.createDirectory(at: liveOffline.deletingLastPathComponent(), withIntermediateDirectories: true)
                try fm.copyItem(at: offlineCache, to: liveOffline)
            }
            if let updateDir { try copyTree(updateDir, to: liveUpdate) }

            let driver = getDriver(workspaceId)
            try prepare(driver)
            try? fm.removeItem(at: rollback)
        } catch {
            lock.lock()
            openDrivers.removeValue(forKey: workspaceId)?.close()
            lock.unlock()
            try? fm.removeItem(at: liveDb)
            try? fm.removeItem(at: liveSandbox)
            try? fm.removeItem(at: liveOffline)
            try? fm.removeItem(at: liveUpdate)
            try? moveIfExists(rollback.appendingPathComponent("workspace.db"), to: liveDb)
            try? moveIfExists(rollback.appendingPathComponent("sandbox"), to: liveSandbox)
            try? moveIfExists(rollback.appendingPathComponent("offline.json"), to: liveOffline)
            try? moveIfExists(rollback.appendingPathComponent("update"), to: liveUpdate)
            try? fm.removeItem(at: rollback)
            throw error
        }
    }

    private func moveIfExists(_ from: URL, to: URL) throws {
        let fm = FileManager.default
        guard fm.fileExists(atPath: from.path) else { return }
        try fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.moveItem(at: from, to: to)
    }

    private func copyTree(_ from: URL, to: URL) throws {
        let fm = FileManager.default
        try fm.createDirectory(at: to, withIntermediateDirectories: true)
        guard let walker = fm.enumerator(at: from, includingPropertiesForKeys: [.isDirectoryKey]) else { return }
        for case let entry as URL in walker {
            let relative = entry.path.hasPrefix(from.path + "/")
                ? String(entry.path.dropFirst(from.path.count + 1))
                : entry.lastPathComponent
            let destination = to.appendingPathComponent(relative)
            let isDirectory = (try? entry.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
            if isDirectory {
                try fm.createDirectory(at: destination, withIntermediateDirectories: true)
            } else {
                try fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? fm.removeItem(at: destination)
                try fm.copyItem(at: entry, to: destination)
            }
        }
    }

    public func activeDatabaseFileNames() -> [String] {
        lock.lock(); defer { lock.unlock() }
        return openDrivers.keys.map { "workspace_\($0).db" }
    }
}

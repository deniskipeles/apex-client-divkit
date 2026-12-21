import Foundation

/// Every byte the app owns, split into non-overlapping buckets. Mirrors
/// `engine.fs.AppStorageReport`.
///
/// iOS Settings shows **App** (the installed `.app`) and **Data** (the sandbox container), so the
/// report keeps them apart: `packageBytes` is the first, `dataBytes` is the second, and the seven
/// data buckets add up to it exactly. Nothing is silently omitted; anything unrecognised lands in
/// `otherDataBytes`.
public struct AppStorageReport: Sendable, Equatable {
    public let packageBytes: Int64
    public let workspaceBytes: Int64
    public let tenantDatabaseBytes: Int64
    public let otherDatabaseBytes: Int64
    public let offlineCacheBytes: Int64
    public let otherFileBytes: Int64
    public let cacheBytes: Int64
    public let otherDataBytes: Int64

    public init(
        packageBytes: Int64 = 0,
        workspaceBytes: Int64 = 0,
        tenantDatabaseBytes: Int64 = 0,
        otherDatabaseBytes: Int64 = 0,
        offlineCacheBytes: Int64 = 0,
        otherFileBytes: Int64 = 0,
        cacheBytes: Int64 = 0,
        otherDataBytes: Int64 = 0
    ) {
        self.packageBytes = packageBytes
        self.workspaceBytes = workspaceBytes
        self.tenantDatabaseBytes = tenantDatabaseBytes
        self.otherDatabaseBytes = otherDatabaseBytes
        self.offlineCacheBytes = offlineCacheBytes
        self.otherFileBytes = otherFileBytes
        self.cacheBytes = cacheBytes
        self.otherDataBytes = otherDataBytes
    }

    public var dataBytes: Int64 {
        workspaceBytes + tenantDatabaseBytes + otherDatabaseBytes
            + offlineCacheBytes + otherFileBytes + cacheBytes + otherDataBytes
    }

    public var totalBytes: Int64 { packageBytes + dataBytes }

    /// The seven data buckets, largest first, for the breakdown rows.
    public var breakdown: [(label: String, bytes: Int64)] {
        [
            ("Workspaces", workspaceBytes),
            ("Workspace databases", tenantDatabaseBytes),
            ("Other databases", otherDatabaseBytes),
            ("Offline cache", offlineCacheBytes),
            ("Other files", otherFileBytes),
            ("Caches", cacheBytes),
            ("Other data", otherDataBytes),
        ]
        .filter { $0.1 > 0 }
        .sorted { $0.1 > $1.1 }
    }
}

/// Partitions an app data directory (plus the package files) into `AppStorageReport` buckets.
/// Mirrors `engine.fs.AppStorageReportBuilder`.
///
/// Pure `FileManager`, so a plain test can drive it with a temporary directory tree. An
/// unreadable entry contributes 0 rather than throwing: a storage report must never crash the
/// Files tab.
public enum AppStorageReportBuilder {

    /// `workspace_<id>.db` and its `-wal` / `-shm` / `-journal` sidecars.
    public static let tenantDatabase = try! NSRegularExpression(pattern: "^workspace_.+\\.db(-wal|-shm|-journal)?$")

    /// - Parameters:
    ///   - dataDir: the app's writable container root. The layout is the one the app creates:
    ///     `workspaces/`, `databases/`, `offline_cache/` beside each other, and `cache/`.
    ///   - packageFiles: the installed bundle and any nested binaries, counted as "App".
    public static func build(dataDir: URL, packageFiles: [URL] = []) -> AppStorageReport {
        let fm = FileManager.default
        let workspaces = dataDir.appendingPathComponent("workspaces", isDirectory: true)
        let databases = dataDir.appendingPathComponent("databases", isDirectory: true)
        let offline = dataDir.appendingPathComponent("offline_cache", isDirectory: true)
        let cache = dataDir.appendingPathComponent("cache", isDirectory: true)
        let accounted = Set([workspaces, databases, offline, cache].map(\.standardizedFileURL.path))

        // Everything at the root that is not one of the four known folders still belongs to
        // somebody: a loose file is a file, a directory is other data.
        var otherFileBytes: Int64 = 0
        var otherDataBytes: Int64 = 0
        for entry in (try? fm.contentsOfDirectory(at: dataDir, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
        where !accounted.contains(entry.standardizedFileURL.path) {
            let isDirectory = (try? entry.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
            if isDirectory { otherDataBytes += sizeOf(entry) } else { otherFileBytes += sizeOf(entry) }
        }

        var tenantDatabaseBytes: Int64 = 0
        var otherDatabaseBytes: Int64 = 0
        for entry in (try? fm.contentsOfDirectory(at: databases, includingPropertiesForKeys: nil)) ?? [] {
            let name = entry.lastPathComponent
            let range = NSRange(name.startIndex..<name.endIndex, in: name)
            if tenantDatabase.firstMatch(in: name, options: [], range: range) != nil {
                tenantDatabaseBytes += sizeOf(entry)
            } else {
                otherDatabaseBytes += sizeOf(entry)
            }
        }

        return AppStorageReport(
            packageBytes: packageFiles.reduce(Int64(0)) { total, url in
                fm.fileExists(atPath: url.path) ? total + sizeOf(url) : total
            },
            workspaceBytes: sizeOf(workspaces),
            tenantDatabaseBytes: tenantDatabaseBytes,
            otherDatabaseBytes: otherDatabaseBytes,
            offlineCacheBytes: sizeOf(offline),
            otherFileBytes: otherFileBytes,
            cacheBytes: sizeOf(cache),
            otherDataBytes: otherDataBytes
        )
    }

    /// Reads the live report: the writable container plus the installed bundle.
    ///
    /// The bundle's bytes are what iOS reports as "App"; the container is "Data".
    public static func live(
        dataDir: URL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0],
        bundle: Bundle = .main
    ) -> AppStorageReport {
        var packageFiles = [bundle.bundleURL]
        if let executable = bundle.executableURL { packageFiles.append(executable) }
        return build(dataDir: dataDir, packageFiles: packageFiles)
    }

    static func sizeOf(_ url: URL) -> Int64 {
        let fm = FileManager.default
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else { return 0 }
        if !isDir.boolValue {
            return ((try? fm.attributesOfItem(atPath: url.path))?[.size] as? NSNumber)?.int64Value ?? 0
        }
        guard let enumerator = fm.enumerator(at: url, includingPropertiesForKeys: [.fileSizeKey, .isRegularFileKey]) else {
            return 0
        }
        var total: Int64 = 0
        for case let child as URL in enumerator {
            let values = try? child.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            if values?.isRegularFile == true { total += Int64(values?.fileSize ?? 0) }
        }
        return total
    }
}

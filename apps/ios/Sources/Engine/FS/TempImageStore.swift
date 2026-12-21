import Foundation

/// Bounded store for the images the vision tools decode by path. Mirrors
/// `engine.fs.TempImageStore`.
///
/// Every OCR / classifier / background-removal / embedding call writes its source image here.
/// Keeping the newest few files and pruning the rest is what stops the cache from growing by a
/// megabyte or three per tool run; `pruneLegacy` cleans up files earlier builds left at the
/// cache root.
public enum TempImageStore {

    public static let dir = "image_source"

    static let fileExtension = ".jpg"
    static let legacyPrefixes = ["picked_", "captured_"]

    /// Writes `bytes` as a new file, keeping at most `keep` images in `dir`. Returns nil when
    /// the write fails; the caller then reports a failed capture rather than a path to nothing.
    public static func store(
        dir: URL,
        bytes: Data,
        prefix: String,
        keep: Int = 4
    ) -> URL? {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        } catch {
            return nil
        }
        // Prune first so a failed write cannot leave the directory one file over the limit.
        _ = prune(dir: dir, keep: max(keep - 1, 0))
        let name = "\(prefix)_\(UInt32.random(in: 0...UInt32.max))\(fileExtension)"
        let url = dir.appendingPathComponent(name)
        do {
            try bytes.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }

    /// Deletes all but the newest `keep` files in `dir`, newest first. Returns bytes freed.
    @discardableResult
    public static func prune(dir: URL, keep: Int) -> Int64 {
        let fm = FileManager.default
        guard let files = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isRegularFileKey]) else {
            return 0
        }
        let regular = files.filter { (try? $0.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true }
        guard regular.count > keep else { return 0 }
        let ordered = regular.sorted { left, right in
            let leftDate = modified(left)
            let rightDate = modified(right)
            if leftDate != rightDate { return leftDate > rightDate }
            return left.lastPathComponent.lowercased() > right.lastPathComponent.lowercased()
        }
        var freed: Int64 = 0
        for file in ordered.dropFirst(keep) {
            let size = sizeOf(file)
            if (try? fm.removeItem(at: file)) != nil { freed += size }
        }
        return freed
    }

    /// Deletes every child of `dir` and returns the bytes freed.
    @discardableResult
    public static func clear(dir: URL) -> Int64 {
        let fm = FileManager.default
        guard let children = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else { return 0 }
        var freed: Int64 = 0
        for child in children {
            let size = sizeOf(child)
            if (try? fm.removeItem(at: child)) != nil { freed += size }
        }
        return freed
    }

    /// Removes `picked_*.jpg` / `captured_*.jpg` written at the cache root by earlier builds.
    @discardableResult
    public static func pruneLegacy(cacheDir: URL) -> Int64 {
        let fm = FileManager.default
        guard let files = try? fm.contentsOfDirectory(at: cacheDir, includingPropertiesForKeys: [.isRegularFileKey]) else {
            return 0
        }
        var freed: Int64 = 0
        for file in files {
            let name = file.lastPathComponent
            guard name.hasSuffix(fileExtension),
                  legacyPrefixes.contains(where: { name.hasPrefix($0) }),
                  (try? file.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { continue }
            let size = sizeOf(file)
            if (try? fm.removeItem(at: file)) != nil { freed += size }
        }
        return freed
    }

    private static func modified(_ url: URL) -> TimeInterval {
        ((try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate?.timeIntervalSince1970) ?? 0
    }

    private static func sizeOf(_ url: URL) -> Int64 {
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) else { return 0 }
        // A directory's own `fileSize` is its inode, not its contents, so walk it instead.
        if isDirectory.boolValue { return AppStorageReportBuilder.sizeOf(url) }
        return ((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize).map(Int64.init) ?? 0
    }
}

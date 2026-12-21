import Foundation

#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Discovers and loads workspaces. Mirrors `engine.workspace.WorkspaceRepository`.
///
/// * `dev` reads plaintext `workspace.json` folders and also accepts workspaces imported at
///   runtime (under `filesDir/workspaces/<id>`).
/// * `prod` reads only `workspace.bin` and refuses to load without a key, so a production build
///   cannot fall back to the plaintext bundle.
public final class WorkspaceRepository {
    public static let MODE_DEV = "dev"
    public static let MODE_PROD = "prod"
    public static let IMPORT_ROOT = "workspaces"

    public struct Failure: Sendable, Equatable {
        public let id: String
        public let reason: String
        public init(id: String, reason: String) {
            self.id = id
            self.reason = reason
        }
    }

    public struct LoadReport: Sendable {
        public let bundles: [WorkspaceBundle]
        public let failures: [Failure]
        public init(bundles: [WorkspaceBundle], failures: [Failure]) {
            self.bundles = bundles
            self.failures = failures
        }
    }

    public let mode: String
    public let workspaceKey: String?
    public let source: WorkspaceSource
    public let binarySource: WorkspaceBinarySource
    /// The app's data directory, so applied gateway updates and dev imports are visible.
    public let filesDir: URL?
    /// Folder that holds `<id>/workspace.json` in the packaged source (Android uses `demo`).
    public let packagedRoot: String

    private let lock = NSLock()
    private var packagedCache: [String: WorkspaceBundle?] = [:]

    public init(
        mode: String,
        workspaceKey: String? = nil,
        source: WorkspaceSource,
        binarySource: WorkspaceBinarySource = MapBinarySource([:]),
        filesDir: URL? = nil,
        packagedRoot: String = "demo"
    ) {
        self.mode = mode
        self.workspaceKey = workspaceKey
        self.source = source
        self.binarySource = binarySource
        self.filesDir = filesDir
        self.packagedRoot = packagedRoot
    }

    public var isDev: Bool { mode == WorkspaceRepository.MODE_DEV }

    /// The dev channel: plaintext bundles from the app resources, plus workspaces imported at
    /// runtime under `filesDir/workspaces/<id>`. A build that ships no bundles still starts —
    /// the launcher is empty and a workspace can be imported over the gateway.
    public static func dev(
        filesDir: URL?,
        bundle: Bundle = .main,
        packagedRoot: String = "Workspaces"
    ) -> WorkspaceRepository {
        WorkspaceRepository(
            mode: MODE_DEV,
            source: BundleWorkspaceSource(bundle: bundle, subdirectory: packagedRoot),
            filesDir: filesDir,
            packagedRoot: ""
        )
    }

    /// The prod channel: only `workspace.bin` containers, read from the app resources.
    public static func prod(
        filesDir: URL?,
        workspaceKey: String?,
        bundle: Bundle = .main,
        packagedRoot: String = "Workspaces"
    ) -> WorkspaceRepository {
        WorkspaceRepository(
            mode: MODE_PROD,
            workspaceKey: workspaceKey,
            source: BundleWorkspaceSource(bundle: bundle, subdirectory: packagedRoot),
            binarySource: BundleBinarySource(bundle: bundle, subdirectory: packagedRoot),
            filesDir: filesDir,
            packagedRoot: ""
        )
    }

    private var keyBytes: [UInt8]? {
        workspaceKey.flatMap { try? WorkspaceCipher.key(from: $0) }
    }

    // MARK: - Discovery

    /// Packaged workspace ids, from `workspaces.json` or (for a folder source) the folder tree.
    public func packagedIds() -> [String] {
        let index = packagedRoot.isEmpty ? "workspaces.json" : "\(packagedRoot)/workspaces.json"
        if let text = source.read(index),
           let doc = JsonValue.parse(text),
           let ids = doc["workspaces"]?.arrayValue {
            return ids.compactMap { $0.stringOrNull }
        }
        if let directory = source as? DirectoryWorkspaceSource {
            let root = packagedRoot.isEmpty ? directory.root : directory.root.appendingPathComponent(packagedRoot)
            let entries = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
            return entries
                .filter { FileManager.default.fileExists(atPath: $0.appendingPathComponent("workspace.json").path) }
                .map(\.lastPathComponent)
                .sorted()
        }
        return []
    }

    /// Every workspace visible to this build: packaged ones plus imported/updated copies.
    public func loadAll() -> LoadReport {
        let ids = packagedIds()
        var bundles: [WorkspaceBundle] = []
        var failures: [Failure] = []

        for id in ids {
            // An applied gateway update outranks both the packaged copy and a dev import.
            if let updated = updatedBundle(id) {
                bundles.append(updated)
                continue
            }
            if isDev, let imported = importedBundle(id) {
                bundles.append(imported)
                continue
            }
            do {
                bundles.append(try load(id))
            } catch {
                failures.append(Failure(id: id, reason: "\(error)"))
            }
        }

        for id in WorkspaceUpdate.installedIds(filesDir) where !ids.contains(id) {
            if let updated = updatedBundle(id), !bundles.contains(where: { $0.id == id }) {
                bundles.append(updated)
            }
        }
        if isDev {
            for id in importedIds() where !ids.contains(id) && !bundles.contains(where: { $0.id == id }) {
                if let imported = importedBundle(id) { bundles.append(imported) }
            }
        }
        return LoadReport(bundles: bundles, failures: failures)
    }

    public func load(_ id: String) throws -> WorkspaceBundle {
        if isDev {
            return try WorkspaceBundleCodec.fromDirectory(
                source: source,
                dir: packagedRoot.isEmpty ? id : "\(packagedRoot)/\(id)"
            )
        }
        return try loadEncrypted(id)
    }

    /// The bundle this build ships for `id`, or nil when it is missing or unreadable.
    /// Cached per process: the card layer asks once per card otherwise.
    public func packagedBundle(_ id: String) -> WorkspaceBundle? {
        lock.lock()
        if let cached = packagedCache[id] {
            lock.unlock()
            return cached
        }
        lock.unlock()
        let bundle = try? load(id)
        lock.lock()
        packagedCache[id] = bundle
        lock.unlock()
        return bundle
    }

    /// Drops memoised bundles; tests use it to re-read an edited folder.
    public func clearPackagedCache() {
        lock.lock()
        packagedCache.removeAll()
        lock.unlock()
    }

    private func loadEncrypted(_ id: String) throws -> WorkspaceBundle {
        guard let keyBytes else {
            throw WorkspaceCipherError("workspace key is not configured for a prod build")
        }
        let path = packagedRoot.isEmpty ? "\(id)/workspace.bin" : "\(packagedRoot)/\(id)/workspace.bin"
        guard let blob = binarySource.readData(path) else {
            throw WorkspaceFormatError("missing encrypted workspace bundle (\(path))")
        }
        return try WorkspaceBundleCodec.decodeAny(WorkspaceCipher.openBundle(blob, key: keyBytes))
    }

    // MARK: - Dev imports and applied updates

    /// A dev import under `filesDir/workspaces/<id>`, which wins over the packaged copy.
    public func importedBundle(_ id: String) -> WorkspaceBundle? {
        guard isDev, let filesDir else { return nil }
        let folder = filesDir
            .appendingPathComponent(WorkspaceRepository.IMPORT_ROOT, isDirectory: true)
            .appendingPathComponent(id, isDirectory: true)
        guard FileManager.default.fileExists(atPath: folder.appendingPathComponent("workspace.json").path) else {
            return nil
        }
        return try? WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: folder),
            origin: "imported"
        )
    }

    public func importedIds() -> [String] {
        guard let filesDir else { return [] }
        let root = filesDir.appendingPathComponent(WorkspaceRepository.IMPORT_ROOT, isDirectory: true)
        let entries = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return entries
            .filter { FileManager.default.fileExists(atPath: $0.appendingPathComponent("workspace.json").path) }
            .map(\.lastPathComponent)
            .sorted()
    }

    /// A bundle applied from the authoring gateway (`workspace_updates/<id>`).
    public func updatedBundle(_ id: String) -> WorkspaceBundle? {
        WorkspaceUpdate.updatedBundle(id, filesDir: filesDir, mode: mode, workspaceKey: workspaceKey)
    }

    // MARK: - Materialising imports

    /// Writes `bundle` to `filesDir/workspaces/<id>` as a plaintext folder tree, which is the
    /// form `fromDirectory` and the gateway both read back. Dev only: a prod build has no
    /// plaintext import path by design.
    @discardableResult
    public static func materialize(_ bundle: WorkspaceBundle, filesDir: URL) throws -> URL {
        let fm = FileManager.default
        let dir = importRoot(filesDir).appendingPathComponent(bundle.id, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)

        func write(_ relative: String, _ text: String) throws {
            let url = dir.appendingPathComponent(relative)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try text.write(to: url, atomically: true, encoding: .utf8)
        }

        try write("workspace.json", WorkspaceBundleCodec.materialManifest(bundle).serialized)
        try write("card.json", bundle.hub.serialized)
        if let catalog = bundle.catalog { try write("tool_catalog.json", catalog.serialized) }
        for card in bundle.cards { try write("tools/\(card.name).json", card.body.serialized) }

        var collectionNames: [String] = []
        for (index, collection) in bundle.collections.enumerated() {
            let name = collection["name"]?.stringOrNull ?? "collection_\(index)"
            collectionNames.append("\(name).json")
            try write("collections/\(name).json", collection.serialized)
        }
        try write(
            "collections/index.json",
            JsonValue.object([
                ("version", .int(1)),
                ("collections", .array(collectionNames.map { .string($0) })),
            ]).serialized
        )
        if !bundle.icons.isEmpty {
            try write(
                "icons/icons.json",
                JsonValue.object(bundle.icons.sorted { $0.key < $1.key }.map { ($0.key, .string($0.value)) }).serialized
            )
        }
        return dir
    }

    /// Deletes an imported copy, so the packaged bundle shows again. Returns false when the
    /// workspace was never imported.
    public static func unload(_ id: String, filesDir: URL) -> Bool {
        let dir = importRoot(filesDir).appendingPathComponent(id, isDirectory: true)
        guard FileManager.default.fileExists(atPath: dir.path) else { return false }
        try? FileManager.default.removeItem(at: dir)
        return !FileManager.default.fileExists(atPath: dir.path)
    }

    /// Deletes every imported copy; the dev tools' "reset" action.
    public static func resetImports(_ filesDir: URL) {
        try? FileManager.default.removeItem(at: importRoot(filesDir))
    }

    public static func importRoot(_ filesDir: URL) -> URL {
        filesDir.appendingPathComponent(IMPORT_ROOT, isDirectory: true)
    }
}

/// One workspace update installed on this device.
public struct WorkspaceUpdateRecord: Sendable, Equatable {
    public let id: String
    public let versionLabel: String
    public let appliedAt: Int64
    public let source: String
    public let sha256: String
}

/// Applies and reads gateway workspace updates (`filesDir/workspace_updates/<id>`).
public enum WorkspaceUpdate {
    public static let ROOT = "workspace_updates"
    public static let BIN = "workspace.bin"
    public static let MANIFEST = "update.json"
    /// A plaintext gateway document, which is what a dev channel update downloads.
    public static let INDEX = "index.json"

    public static func folder(_ id: String, filesDir: URL) -> URL {
        filesDir.appendingPathComponent(ROOT, isDirectory: true).appendingPathComponent(id, isDirectory: true)
    }

    public static func installedIds(_ filesDir: URL?) -> [String] {
        guard let filesDir else { return [] }
        let root = filesDir.appendingPathComponent(ROOT, isDirectory: true)
        let entries = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return entries
            .filter { folder in
                FileManager.default.fileExists(atPath: folder.appendingPathComponent(BIN).path)
                    || FileManager.default.fileExists(atPath: folder.appendingPathComponent("workspace.json").path)
                    || FileManager.default.fileExists(atPath: folder.appendingPathComponent(INDEX).path)
            }
            .map(\.lastPathComponent)
            .sorted()
    }

    /// Reads an applied update: the sealed container in both channels, or plaintext in dev.
    public static func updatedBundle(
        _ id: String,
        filesDir: URL?,
        mode: String,
        workspaceKey: String?
    ) -> WorkspaceBundle? {
        guard let filesDir else { return nil }
        let dir = folder(id, filesDir: filesDir)
        let bin = dir.appendingPathComponent(BIN)
        if FileManager.default.fileExists(atPath: bin.path) {
            guard let key = workspaceKey.flatMap({ try? WorkspaceCipher.key(from: $0) }),
                  let blob = try? Data(contentsOf: bin),
                  let text = try? WorkspaceCipher.openBundle(blob, key: key) else {
                return nil
            }
            return try? WorkspaceBundleCodec.decodeAny(text)
        }
        guard mode == WorkspaceRepository.MODE_DEV else { return nil }
        if let bundle = try? WorkspaceBundleCodec.fromDirectory(
            source: DirectoryWorkspaceSource(root: dir),
            origin: "update"
        ) {
            return bundle
        }
        // A gateway `index.json` is the single-object form, not a folder of files, so it is
        // decoded on its own when the folder parse does not apply.
        guard let data = try? Data(contentsOf: dir.appendingPathComponent(INDEX)),
              let text = String(data: data, encoding: .utf8) else { return nil }
        return try? WorkspaceBundleCodec.decodeAny(text)
    }

    public static func record(_ id: String, filesDir: URL) -> WorkspaceUpdateRecord? {
        let file = folder(id, filesDir: filesDir).appendingPathComponent(MANIFEST)
        guard let data = try? Data(contentsOf: file),
              let doc = JsonValue.parse(String(decoding: data, as: UTF8.self)) else { return nil }
        return WorkspaceUpdateRecord(
            id: id,
            versionLabel: doc["versionLabel"]?.stringOrNull ?? "v1.0.0",
            appliedAt: doc["appliedAt"]?.intOrNull ?? 0,
            source: doc["source"]?.stringOrNull ?? "gateway",
            sha256: doc["sha256"]?.stringOrNull ?? ""
        )
    }

    /// Installs a sealed `APXW` container after checking its licence, then writes `update.json`.
    @discardableResult
    public static func store(
        container: Data,
        key: [UInt8],
        filesDir: URL,
        appId: String?,
        source: String = "gateway",
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        watermark: Int64 = 0
    ) throws -> WorkspaceBundle {
        guard WorkspaceCipher.isEncrypted(container) else {
            throw WorkspaceCipherError("update is not an APXW container")
        }
        let text = try WorkspaceCipher.openBundle(container, key: key)
        let bundle = try WorkspaceBundleCodec.decodeAny(text)
        guard !bundle.id.isEmpty else { throw WorkspaceFormatError("update has no workspace id") }
        let access = WorkspaceAccessPolicy.evaluate(
            manifest: bundle.manifest,
            appId: appId,
            now: now,
            watermark: watermark
        )
        guard access.isGranted else {
            throw WorkspaceFormatError("workspace update is not licensed: \(WorkspaceAccessPolicy.describe(access))")
        }

        let dir = folder(bundle.id, filesDir: filesDir)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try container.write(to: dir.appendingPathComponent(BIN), options: .atomic)
        let record: JsonValue = .object([
            ("versionLabel", .string(bundle.versionLabel)),
            ("appliedAt", .int(now)),
            ("source", .string(source)),
            ("sha256", .string(sha256Hex(container)))
        ])
        try record.serialized.data(using: .utf8)?.write(to: dir.appendingPathComponent(MANIFEST), options: .atomic)
        return bundle
    }

    /// Removes an applied update, so the packaged workspace is used again.
    public static func remove(_ id: String, filesDir: URL) {
        try? FileManager.default.removeItem(at: folder(id, filesDir: filesDir))
    }

    /// `<base>` for a workspace's published update documents.
    ///
    /// `manifest.urls.updates.baseUrl` → the build's `GATEWAY_URL` → `urls.tunnel + /workspaces`
    /// (the shipped tunnel hosts are demo placeholders, so they are only the last resort).
    public static func endpoint(manifest: JsonValue, gatewayUrl: String?) -> URL? {
        if let base = manifest["urls"]?["updates"]?["baseUrl"]?.stringOrNull, let url = URL(string: base) {
            return url
        }
        if let gatewayUrl, !gatewayUrl.isEmpty, let url = URL(string: gatewayUrl) {
            return url
        }
        if let tunnel = manifest["urls"]?["tunnel"]?.stringOrNull,
           let url = URL(string: tunnel + "/workspaces") {
            return url
        }
        return nil
    }

    /// The published slug: `manifest.urls.updates.slug`, else the manifest id with `_` → `-`.
    public static func slug(manifest: JsonValue) -> String {
        if let slug = manifest["urls"]?["updates"]?["slug"]?.stringOrNull, !slug.isEmpty { return slug }
        return (manifest["id"]?.stringOrNull ?? "").replacingOccurrences(of: "_", with: "-")
    }

    public static func bundleURL(base: URL, slug: String) -> URL {
        base.appendingPathComponent(slug).appendingPathComponent(BIN)
    }

    /// Downloads a container. `<base>/<slug>/workspace.bin` first, then the dev-server's
    /// `index.json`, which a static `python3 -m http.server` over the bundle tree also serves.
    public static func download(base: URL, slug: String) async throws -> Data {
        let bin = bundleURL(base: base, slug: slug)
        do {
            return try await fetch(bin)
        } catch {
            let index = base.appendingPathComponent(slug).appendingPathComponent("index.json")
            return try await fetch(index)
        }
    }

    public static func fetch(_ url: URL) async throws -> Data {
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw WorkspaceFormatError("GET \(url.path) answered \(http.statusCode)")
        }
        return data
    }

    static func sha256Hex(_ data: Data) -> String {
        WorkspaceCipher.sha256Hex(data)
    }
}

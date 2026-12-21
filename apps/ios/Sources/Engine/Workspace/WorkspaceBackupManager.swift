import Foundation
import CSQLite

#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// Workspace backup and restore. Mirrors `engine.workspace.WorkspaceBackupManager`.
///
/// An archive is `backup.json` + `db/workspace.db` + `files/` + optional `offline_cache/` and
/// `update/`. The database is a `VACUUM INTO` snapshot, so a card action running in the
/// background cannot leave a torn file in the archive.
///
/// **Plain vs encrypted.** `plain: true` writes a normal `.zip` (dev only). Otherwise the zip is
/// wrapped as `APXB | 1 | salt (16) | nonce (12) | AES-256-GCM(zip)`. A non-blank passphrase
/// derives the key with PBKDF2-HMAC-SHA256 (100k iterations); a blank one uses the workspace key.
/// `inspect` and `restore` try the supplied passphrase first, then the build key, so a
/// device-key backup restores without asking again.
///
/// **Restore is validated before it touches live data.** `unpack` rejects Zip Slip entries and
/// caps the uncompressed total at 250 MB; every `sha256s` entry is verified; `PRAGMA quick_check`
/// must return `ok`; a `user_version` newer than `WorkspaceDatabase.Schema.version` is rejected;
/// and an `update/workspace.bin` must decrypt and pass `WorkspaceAccessPolicy`.
public enum WorkspaceBackupManager {

    public static let format = "apex.workspace.backup/1"
    static let magic: [UInt8] = Array("APXB".utf8)
    static let version: UInt8 = 1
    static let saltBytes = 16
    static let nonceBytes = 12
    static let tagBytes = 16
    public static let maxUncompressedBytes = 250 * 1024 * 1024
    public static let maxEntries = 10_000
    public static let databaseEntry = "db/workspace.db"

    static let idRegex = try! NSRegularExpression(pattern: "^[a-zA-Z0-9_-]{1,64}$")

    public struct BackupInfo: Sendable, Equatable {
        public let workspaceId: String
        public let createdAt: Int64
        public let dbSchemaVersion: Int64
        public let workspaceVersion: String?
        public let sizeBytes: Int64
        public let encrypted: Bool
        public let hasUpdate: Bool
        public let fileCount: Int
    }

    public struct RestoreResult: Sendable, Equatable {
        public let workspaceId: String
        public let recordCount: Int64
        public let fileCount: Int
        public let workspaceVersion: String?
        public let updateInstalled: Bool
    }

    public struct BackupError: Error, CustomStringConvertible, Equatable {
        public let message: String
        public init(_ message: String) { self.message = message }
        public var description: String { message }
    }

    // MARK: - Export

    /// Builds a backup archive at `output`.
    public static func export(
        workspaceId: String,
        manager: WorkspaceManager,
        filesDir: URL,
        cacheDir: URL,
        output: URL,
        passphrase: String? = nil,
        workspaceKey: [UInt8]? = nil,
        plain: Bool = false,
        includeOfflineCache: Bool = true,
        includeUpdate: Bool = true,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> BackupInfo {
        let range = NSRange(workspaceId.startIndex..<workspaceId.endIndex, in: workspaceId)
        guard idRegex.firstMatch(in: workspaceId, range: range) != nil else {
            throw BackupError("Invalid workspaceId: \(workspaceId)")
        }
        let fm = FileManager.default
        let temp = cacheDir.appendingPathComponent("backup_tmp/\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: temp, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: temp) }

        let dbSnapshot = temp.appendingPathComponent("workspace.db")
        try manager.vacuumInto(workspaceId, destination: dbSnapshot)

        let sandbox = filesDir.appendingPathComponent("workspaces/\(workspaceId)", isDirectory: true)
        let offline = includeOfflineCache
            ? filesDir.appendingPathComponent("offline_cache/\(workspaceId).json")
            : nil
        let update = includeUpdate ? WorkspaceUpdate.folder(workspaceId, filesDir: filesDir) : nil

        var entries: [(String, URL)] = [(databaseEntry, dbSnapshot)]
        entries.append(contentsOf: files(in: sandbox).map { ("files/\($0.0)", $0.1) })
        if let offline, fm.fileExists(atPath: offline.path) {
            entries.append(("offline_cache/\(workspaceId).json", offline))
        }
        if let update, fm.fileExists(atPath: update.path) {
            entries.append(contentsOf: files(in: update).map { ("update/\($0.0)", $0.1) })
        }

        var hashes: [(String, JsonValue)] = []
        for (name, url) in entries {
            guard let data = try? Data(contentsOf: url) else {
                throw BackupError("Cannot read \(name) for the backup")
            }
            hashes.append((name, .string(WorkspaceCipher.sha256Hex(data))))
        }

        let version = workspaceVersionLabel(workspaceId, filesDir: filesDir)
        var manifestPairs: [(String, JsonValue)] = [
            ("format", .string(format)),
            ("workspaceId", .string(workspaceId)),
            ("dbSchemaVersion", .int(WorkspaceDatabase.Schema.versionValue)),
        ]
        if let version { manifestPairs.append(("workspaceVersion", .string(version))) }
        manifestPairs.append(("createdAt", .int(now)))
        manifestPairs.append(("appFilesDirPrefix", .string(filesDir.standardizedFileURL.path)))
        manifestPairs.append(("sha256s", .object(hashes)))
        let manifest = JsonValue.object(manifestPairs)

        var zipEntries = [WorkspaceZip.Entry(name: "backup.json", bytes: Data(manifest.serialized.utf8))]
        for (name, url) in entries {
            guard let data = try? Data(contentsOf: url) else {
                throw BackupError("Cannot read \(name) for the backup")
            }
            zipEntries.append(WorkspaceZip.Entry(name: name, bytes: data))
        }
        let zip = try WorkspaceZip.write(zipEntries)

        try fm.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)
        if plain {
            try zip.write(to: output, options: .atomic)
        } else {
            try seal(zip, passphrase: passphrase, workspaceKey: workspaceKey).write(to: output, options: .atomic)
        }
        let size = (try? fm.attributesOfItem(atPath: output.path)[.size] as? NSNumber)??.int64Value ?? 0
        return BackupInfo(
            workspaceId: workspaceId,
            createdAt: now,
            dbSchemaVersion: WorkspaceDatabase.Schema.versionValue,
            workspaceVersion: version,
            sizeBytes: size,
            encrypted: !plain,
            hasUpdate: entries.contains { $0.0.hasPrefix("update/") },
            fileCount: entries.count
        )
    }

    // MARK: - Inspect

    /// Reads the archive metadata without touching live workspace data.
    public static func inspect(
        archive: Data,
        passphrase: String? = nil,
        workspaceKey: [UInt8]? = nil
    ) throws -> BackupInfo {
        let zip = try unseal(archive, passphrase: passphrase, workspaceKey: workspaceKey)
        let entries = try unpack(zip)
        let manifest = try readManifest(entries)
        try verifyHashes(entries, manifest: manifest)
        return try infoFrom(manifest, sizeBytes: Int64(archive.count), encrypted: isEncrypted(archive))
    }

    // MARK: - Restore

    /// Validates and installs `archive`. The live workspace is untouched until every checksum,
    /// schema check and update-licence check succeeds. `overwrite` must be true when the
    /// workspace already exists on this device.
    public static func restore(
        archive: Data,
        manager: WorkspaceManager,
        filesDir: URL,
        cacheDir: URL,
        passphrase: String? = nil,
        workspaceKey: [UInt8]? = nil,
        appId: String? = nil,
        watermark: Int64 = 0,
        overwrite: Bool = false,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) throws -> RestoreResult {
        let zip = try unseal(archive, passphrase: passphrase, workspaceKey: workspaceKey)
        let entries = try unpack(zip)
        let manifest = try readManifest(entries)
        let fm = FileManager.default
        let staging = cacheDir.appendingPathComponent("restore_staging/\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: staging) }
        try stage(entries, into: staging)
        guard let workspaceId = manifest["workspaceId"]?.stringOrNull else {
            throw BackupError("backup.json has no workspaceId")
        }
        let range = NSRange(workspaceId.startIndex..<workspaceId.endIndex, in: workspaceId)
        guard idRegex.firstMatch(in: workspaceId, range: range) != nil else {
            throw BackupError("Invalid workspace id in backup: \(workspaceId)")
        }
        try verifyHashes(entries, manifest: manifest)

        let db = staging.appendingPathComponent(databaseEntry)
        guard fm.fileExists(atPath: db.path) else {
            throw BackupError("Backup is missing \(databaseEntry)")
        }
        try validateDatabase(db)

        let updateDir = staging.appendingPathComponent("update", isDirectory: true)
        let hasUpdate = FileManager.default.fileExists(atPath: updateDir.path)
        let updateInstalled = !hasUpdate
            || updateIsUsable(updateDir, workspaceId: workspaceId, appId: appId, watermark: watermark, now: now, workspaceKey: workspaceKey)
        let updateToInstall = updateInstalled && hasUpdate ? updateDir : nil

        let liveDb = manager.databaseURL(workspaceId)
        if fm.fileExists(atPath: liveDb.path), !overwrite {
            throw BackupError("Workspace '\(workspaceId)' already exists; confirm overwrite")
        }

        let oldPrefix = manifest["appFilesDirPrefix"]?.stringOrNull ?? ""
        let newPrefix = filesDir.standardizedFileURL.path
        let sandbox = staging.appendingPathComponent("files", isDirectory: true)
        let offline = staging.appendingPathComponent("offline_cache/\(workspaceId).json")

        var recordCount: Int64 = 0
        try manager.replaceFromBackup(
            workspaceId: workspaceId,
            database: db,
            sandbox: fm.fileExists(atPath: sandbox.path) ? sandbox : nil,
            offlineCache: fm.fileExists(atPath: offline.path) ? offline : nil,
            updateDir: updateToInstall,
            filesDir: filesDir
        ) { driver in
            rewriteRecordPaths(driver, oldPrefix: oldPrefix, oldId: workspaceId, newPrefix: newPrefix, newId: workspaceId)
            let cursor = driver.executeQuery(identifier: nil, sql: "SELECT COUNT(*) FROM records", parameters: 0, binders: nil)
            recordCount = cursor.next() ? (cursor.getLong(index: 0) ?? 0) : 0
        }
        let offlineLive = filesDir.appendingPathComponent("offline_cache/\(workspaceId).json")
        rewriteOfflineCache(offlineLive, oldPrefix: oldPrefix, oldId: workspaceId, newPrefix: newPrefix, newId: workspaceId)

        return RestoreResult(
            workspaceId: workspaceId,
            recordCount: recordCount,
            fileCount: fm.fileExists(atPath: sandbox.path) ? files(in: sandbox).count : 0,
            workspaceVersion: manifest["workspaceVersion"]?.stringOrNull,
            updateInstalled: updateInstalled
        )
    }

    // MARK: - Container

    public static func isEncrypted(_ blob: Data) -> Bool {
        blob.count > 5 + saltBytes + nonceBytes
            && Array(blob.prefix(4)) == magic
            && blob[4] == version
    }

    static func seal(_ zip: Data, passphrase: String?, workspaceKey: [UInt8]?) throws -> Data {
        var salt = [UInt8](repeating: 0, count: saltBytes)
        for index in salt.indices { salt[index] = UInt8.random(in: 0...255) }
        let derived: [UInt8]
        if let passphrase, !passphrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            derived = try pbkdf2Key(key: Array(passphrase.utf8), salt: salt)
        } else if let workspaceKey {
            derived = workspaceKey
        } else {
            throw BackupError("Encrypted backup needs a passphrase or a workspace key")
        }
        var nonce = [UInt8](repeating: 0, count: nonceBytes)
        for index in nonce.indices { nonce[index] = UInt8.random(in: 0...255) }

        let sealed = try AES.GCM.seal(
            zip,
            using: SymmetricKey(data: derived),
            nonce: AES.GCM.Nonce(data: Data(nonce))
        )
        var out = Data(magic)
        out.append(version)
        out.append(contentsOf: salt)
        out.append(contentsOf: nonce)
        out.append(sealed.ciphertext)
        out.append(sealed.tag)
        return out
    }

    static func unseal(_ archive: Data, passphrase: String?, workspaceKey: [UInt8]?) throws -> Data {
        guard isEncrypted(archive) else { return archive }
        guard archive.count > 5 + saltBytes + nonceBytes + tagBytes else {
            throw BackupError("Encrypted backup is truncated")
        }
        let salt = Array(archive[5..<(5 + saltBytes)])
        let nonce = Data(archive[(5 + saltBytes)..<(5 + saltBytes + nonceBytes)])
        let body = archive.dropFirst(5 + saltBytes + nonceBytes)

        var candidates: [[UInt8]] = []
        if let passphrase, !passphrase.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            candidates.append(try pbkdf2Key(key: Array(passphrase.utf8), salt: salt))
        }
        if let workspaceKey, !candidates.contains(workspaceKey) {
            candidates.append(workspaceKey)
        }
        guard !candidates.isEmpty else {
            throw BackupError("Encrypted backup needs a passphrase or a workspace key")
        }

        var lastError: Error?
        for key in candidates {
            do {
                let box = try AES.GCM.SealedBox(
                    nonce: AES.GCM.Nonce(data: nonce),
                    ciphertext: Data(body.dropLast(tagBytes)),
                    tag: Data(body.suffix(tagBytes))
                )
                return try AES.GCM.open(box, using: SymmetricKey(data: key))
            } catch {
                lastError = error
            }
        }
        _ = lastError
        throw BackupError("Wrong passphrase or workspace key")
    }

    /// PBKDF2-HMAC-SHA256, 100k iterations, 32-byte key — the same derivation as Android's
    /// `CryptoEngine.deriveBackupKey`.
    static func pbkdf2Key(key password: [UInt8], salt: [UInt8], iterations: Int = 100_000) throws -> [UInt8] {
        let passwordKey = SymmetricKey(data: Data(password))
        var derived: [UInt8] = []
        var block: UInt32 = 1
        while derived.count < 32 {
            var salted = salt
            salted.append(contentsOf: [
                UInt8(block >> 24 & 0xff), UInt8(block >> 16 & 0xff),
                UInt8(block >> 8 & 0xff), UInt8(block & 0xff),
            ])
            var u = [UInt8](HMAC<SHA256>.authenticationCode(for: Data(salted), using: passwordKey))
            var t = u
            if iterations > 1 {
                for _ in 1..<iterations {
                    u = [UInt8](HMAC<SHA256>.authenticationCode(for: Data(u), using: passwordKey))
                    for index in t.indices { t[index] ^= u[index] }
                }
            }
            derived.append(contentsOf: t)
            block += 1
        }
        return Array(derived.prefix(32))
    }

    // MARK: - Unpacking

    /// Unpacks the archive body into a map of entry name -> bytes, rejecting unsafe names and
    /// capping the total.
    public static func unpack(_ zip: Data) throws -> [String: Data] {
        let entries = try WorkspaceZip.entries(zip)
        guard entries.count <= maxEntries else {
            throw BackupError("Backup contains more than \(maxEntries) entries")
        }
        var out: [String: Data] = [:]
        var total = 0
        for entry in entries {
            let name = entry.name.replacingOccurrences(of: "\\", with: "/")
            guard !name.isEmpty else { continue }
            guard name.count <= 512 else { throw BackupError("Blocked overlong zip entry name") }
            guard !name.hasPrefix("/"), !name.split(separator: "/").contains("..") else {
                throw BackupError("Blocked unsafe zip entry: \(entry.name)")
            }
            total += entry.bytes.count
            guard total <= maxUncompressedBytes else {
                throw BackupError("Backup expands beyond the \(maxUncompressedBytes / (1024 * 1024)) MB limit")
            }
            out[name] = entry.bytes
        }
        return out
    }

    /// Writes the unpacked entries under `root`, refusing any name that escapes it.
    static func stage(_ entries: [String: Data], into root: URL) throws {
        let fm = FileManager.default
        let base = root.standardizedFileURL
        for (name, bytes) in entries {
            guard !name.hasPrefix("/"), !name.split(separator: "/").contains("..") else {
                throw BackupError("Blocked unsafe zip entry: \(name)")
            }
            let destination = base.appendingPathComponent(name).standardizedFileURL
            guard destination.path.hasPrefix(base.path + "/") else {
                throw BackupError("Blocked unsafe zip entry: \(name)")
            }
            try fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
            try bytes.write(to: destination)
        }
    }

    static func readManifest(_ unpacked: [String: Data]) throws -> JsonValue {
        guard let data = unpacked["backup.json"] else {
            throw BackupError("Backup is missing backup.json")
        }
        guard let doc = JsonValue.parse(String(decoding: data, as: UTF8.self)), doc.objectPairs != nil else {
            throw BackupError("backup.json is not valid JSON")
        }
        let format = doc["format"]?.stringOrNull
        guard format == self.format else {
            throw BackupError("Unsupported backup format: \(format ?? "missing")")
        }
        return doc
    }

    static func verifyHashes(_ unpacked: [String: Data], manifest: JsonValue) throws {
        guard let hashes = manifest["sha256s"], hashes.objectPairs != nil else {
            throw BackupError("backup.json has no sha256s")
        }
        guard hashes[databaseEntry]?.stringOrNull?.isEmpty == false else {
            throw BackupError("backup.json has no checksum for \(databaseEntry)")
        }
        for (name, value) in hashes.objectPairs ?? [] {
            guard let expected = value.stringOrNull else {
                throw BackupError("Invalid checksum for \(name)")
            }
            guard !name.hasPrefix("/"), !name.split(separator: "/").contains("..") else {
                throw BackupError("Blocked unsafe checksum path: \(name)")
            }
            guard let bytes = unpacked[name] else {
                throw BackupError("Backup is missing \(name)")
            }
            guard WorkspaceCipher.sha256Hex(bytes).caseInsensitiveCompare(expected) == .orderedSame else {
                throw BackupError("Checksum mismatch for \(name)")
            }
        }
    }

    static func infoFrom(_ manifest: JsonValue, sizeBytes: Int64, encrypted: Bool) throws -> BackupInfo {
        guard let workspaceId = manifest["workspaceId"]?.stringOrNull else {
            throw BackupError("backup.json has no workspaceId")
        }
        let range = NSRange(workspaceId.startIndex..<workspaceId.endIndex, in: workspaceId)
        guard idRegex.firstMatch(in: workspaceId, range: range) != nil else {
            throw BackupError("Invalid workspace id in backup: \(workspaceId)")
        }
        let hashes = manifest["sha256s"]?.objectPairs ?? []
        return BackupInfo(
            workspaceId: workspaceId,
            createdAt: manifest["createdAt"]?.intOrNull ?? 0,
            dbSchemaVersion: manifest["dbSchemaVersion"]?.intOrNull ?? 0,
            workspaceVersion: manifest["workspaceVersion"]?.stringOrNull,
            sizeBytes: sizeBytes,
            encrypted: encrypted,
            hasUpdate: hashes.contains { $0.0.hasPrefix("update/") },
            fileCount: hashes.count
        )
    }

    // MARK: - Validation

    /// `PRAGMA quick_check` must return `ok`, and a schema newer than this build is refused
    /// rather than migrated downwards.
    public static func validateDatabase(_ url: URL) throws {
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_READONLY
        guard sqlite3_open_v2(url.path, &handle, flags, nil) == SQLITE_OK, let db = handle else {
            throw BackupError("Backup database cannot be opened")
        }
        defer { sqlite3_close_v2(db) }

        var statement: OpaquePointer?
        if sqlite3_prepare_v2(db, "PRAGMA quick_check;", -1, &statement, nil) == SQLITE_OK, let statement {
            defer { sqlite3_finalize(statement) }
            while sqlite3_step(statement) == SQLITE_ROW {
                let result = sqlite3_column_text(statement, 0).map { String(cString: $0) } ?? ""
                if result != "ok" { throw BackupError("Backup database is corrupt: \(result)") }
            }
        }
        var versionStatement: OpaquePointer?
        var version: Int64 = 0
        if sqlite3_prepare_v2(db, "PRAGMA user_version;", -1, &versionStatement, nil) == SQLITE_OK, let versionStatement {
            defer { sqlite3_finalize(versionStatement) }
            if sqlite3_step(versionStatement) == SQLITE_ROW {
                version = sqlite3_column_int64(versionStatement, 0)
            }
        }
        guard version <= WorkspaceDatabase.Schema.versionValue else {
            throw BackupError("Backup was created by a newer version of ApexClient")
        }
    }

    /// A portable backup must still restore its data when the applied update is tied to another
    /// build key or another device. Returning false drops the update; the records and files are
    /// still installed, exactly like a backup taken before the update was applied.
    static func updateIsUsable(
        _ updateDir: URL,
        workspaceId: String,
        appId: String?,
        watermark: Int64,
        now: Int64,
        workspaceKey: [UInt8]?
    ) -> Bool {
        let fm = FileManager.default
        let encrypted = updateDir.appendingPathComponent(WorkspaceUpdate.BIN)
        let plain = updateDir.appendingPathComponent("workspace.json")
        let text: String
        if fm.fileExists(atPath: encrypted.path) {
            guard let workspaceKey,
                  let blob = try? Data(contentsOf: encrypted),
                  let opened = try? WorkspaceCipher.openBundle(blob, key: workspaceKey) else { return false }
            text = opened
        } else if fm.fileExists(atPath: plain.path) {
            guard let read = try? String(contentsOf: plain, encoding: .utf8) else { return false }
            text = read
        } else {
            return true
        }
        guard let bundle = try? WorkspaceBundleCodec.decodeAny(text) else { return false }
        if !bundle.id.isEmpty, bundle.id != workspaceId { return false }
        return WorkspaceAccessPolicy.evaluate(
            manifest: bundle.manifest,
            appId: appId,
            now: now,
            watermark: watermark
        ).isGranted
    }

    // MARK: - Path rewriting

    static func rewriteRecordPaths(
        _ driver: SqlDriver,
        oldPrefix: String,
        oldId: String,
        newPrefix: String,
        newId: String
    ) {
        var rows: [(String, String)] = []
        let cursor = driver.executeQuery(identifier: nil, sql: "SELECT id, data FROM records", parameters: 0, binders: nil)
        while cursor.next() {
            guard let id = cursor.getString(index: 0) else { continue }
            rows.append((id, cursor.getString(index: 1) ?? "{}"))
        }
        for (id, raw) in rows {
            guard let parsed = JsonValue.parse(raw) else { continue }
            let rewritten = rewrite(parsed, oldPrefix: oldPrefix, oldId: oldId, newPrefix: newPrefix, newId: newId)
            guard rewritten != parsed else { continue }
            driver.executeUpdate(
                identifier: nil,
                sql: "UPDATE records SET data = ? WHERE id = ?",
                parameters: 2
            ) { st in
                st.bindString(index: 0, string: rewritten.serialized)
                st.bindString(index: 1, string: id)
            }
        }
    }

    static func rewriteOfflineCache(
        _ file: URL,
        oldPrefix: String,
        oldId: String,
        newPrefix: String,
        newId: String
    ) {
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return }
        let rewritten = rewriteString(text, oldPrefix: oldPrefix, oldId: oldId, newPrefix: newPrefix, newId: newId)
        if rewritten != text { try? rewritten.write(to: file, atomically: true, encoding: .utf8) }
    }

    static func rewrite(_ value: JsonValue, oldPrefix: String, oldId: String, newPrefix: String, newId: String) -> JsonValue {
        switch value {
        case let .string(text):
            return .string(rewriteString(text, oldPrefix: oldPrefix, oldId: oldId, newPrefix: newPrefix, newId: newId))
        case let .array(items):
            return .array(items.map { rewrite($0, oldPrefix: oldPrefix, oldId: oldId, newPrefix: newPrefix, newId: newId) })
        case let .object(pairs):
            return .object(pairs.map { ($0.0, rewrite($0.1, oldPrefix: oldPrefix, oldId: oldId, newPrefix: newPrefix, newId: newId)) })
        default:
            return value
        }
    }

    static func rewriteString(_ value: String, oldPrefix: String, oldId: String, newPrefix: String, newId: String) -> String {
        var result = value
        if !oldPrefix.isEmpty {
            result = result.replacingOccurrences(
                of: "\(oldPrefix)/workspaces/\(oldId)/",
                with: "\(newPrefix)/workspaces/\(newId)/"
            )
        }
        return result.replacingOccurrences(of: "/files/workspaces/\(oldId)/", with: "/files/workspaces/\(newId)/")
    }

    // MARK: - Helpers

    static func files(in root: URL) -> [(String, URL)] {
        let fm = FileManager.default
        guard let walker = fm.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey]) else { return [] }
        var out: [(String, URL)] = []
        for case let entry as URL in walker {
            let isDirectory = (try? entry.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
            guard !isDirectory else { continue }
            let relative = entry.path.hasPrefix(root.path + "/")
                ? String(entry.path.dropFirst(root.path.count + 1))
                : entry.lastPathComponent
            out.append((relative, entry))
        }
        return out.sorted { $0.0 < $1.0 }
    }

    static func workspaceVersionLabel(_ workspaceId: String, filesDir: URL) -> String? {
        if let update = WorkspaceUpdate.record(workspaceId, filesDir: filesDir) { return update.versionLabel }
        if let imported = DevWorkspaceImport.importedBundle(workspaceId, filesDir: filesDir) { return imported.versionLabel }
        return nil
    }
}

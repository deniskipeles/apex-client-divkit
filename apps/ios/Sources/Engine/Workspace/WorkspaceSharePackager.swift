import Foundation

/// Peer-to-peer `.bin` sharing: serve the gateway/build-signed workspace verbatim and verify
/// what the other handset sent before it can touch `workspace_updates/`. Mirrors
/// `engine.workspace.WorkspaceSharePackager`.
///
/// The sender never re-encodes or re-keys a bundle. The bytes are the exact `APXW` document the
/// gateway published (or the prod build ships), so the receiver's normal licence check is the
/// only authority that can accept or bounce it.
public enum WorkspaceSharePackager {

    /// `manifest.access.allowPeerShare = false` opts a workspace out of peer transfers.
    public static let peerShareFlag = "allowPeerShare"

    public struct Package: Sendable, Equatable {
        public let id: String
        public let title: String
        public let versionLabel: String
        public let bytes: Data
        public let sha256: String
        public let restricted: Bool
    }

    public enum Verdict: Sendable, Equatable {
        case accepted(bundle: WorkspaceBundle, bytes: Data, encrypted: Bool, sourceUrl: String)
        case bounced(reason: String, code: String, httpStatus: Int)

        public var isAccepted: Bool {
            if case .accepted = self { return true }
            return false
        }
    }

    public static func peerShareAllowed(_ bundle: WorkspaceBundle) -> Bool {
        guard let access = bundle.manifest["access"], access.objectPairs != nil else { return true }
        return access[peerShareFlag]?.boolOrNull ?? true
    }

    /// True when the bundle carries a pin or an expiry, which the receiver must honour.
    public static func isRestricted(_ bundle: WorkspaceBundle) -> Bool {
        guard let access = bundle.manifest["access"], access.objectPairs != nil else { return false }
        let pinned = !(access["pinnedAppIds"]?.arrayValue ?? []).isEmpty
        return pinned || WorkspaceAccessPolicy.expiry(access: access) != nil
    }

    /// Reads the existing signed `.bin` without modifying it.
    ///
    /// An applied gateway update wins over the packaged asset. A dev import or a plaintext demo
    /// folder has no signed container, so it cannot be shared until it is pulled from a gateway.
    public static func loadShareableBin(
        id: String,
        filesDir: URL,
        key: [UInt8]?,
        packagedBin: URL? = nil
    ) throws -> Package {
        let updated = WorkspaceUpdate.folder(id, filesDir: filesDir).appendingPathComponent(WorkspaceUpdate.BIN)
        let bytes: Data
        if FileManager.default.fileExists(atPath: updated.path) {
            bytes = try Data(contentsOf: updated)
        } else if let packagedBin, FileManager.default.fileExists(atPath: packagedBin.path) {
            bytes = try Data(contentsOf: packagedBin)
        } else {
            throw ShareError("No signed workspace.bin on device. Update from the gateway first to share this workspace.")
        }

        guard WorkspaceCipher.isEncrypted(bytes) else {
            throw ShareError("The stored workspace.bin is not an APXW container.")
        }
        guard let key else {
            throw ShareError("This build has no workspace key, so it cannot inspect the signed workspace.bin.")
        }

        let bundle: WorkspaceBundle
        do {
            let text = try WorkspaceCipher.openBundle(bytes, key: key)
            bundle = try WorkspaceBundleCodec.decodeAny(text)
        } catch {
            throw ShareError("Cannot read workspace.bin with this build's workspace key.")
        }
        guard bundle.id == id else {
            throw ShareError("workspace.bin belongs to '\(bundle.id)', not '\(id)'.")
        }
        guard peerShareAllowed(bundle) else {
            throw ShareError("This workspace does not permit peer sharing")
        }
        return Package(
            id: bundle.id,
            title: bundle.title,
            versionLabel: bundle.versionLabel,
            bytes: bytes,
            sha256: WorkspaceCipher.sha256Hex(bytes),
            restricted: isRestricted(bundle)
        )
    }

    /// Decrypts and licenses a received body. Nothing is written here: the caller installs only
    /// an `accepted` verdict, so a bounce leaves `filesDir/workspace_updates/` untouched.
    public static func verify(
        bytes: Data,
        key: [UInt8]?,
        appId: String?,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        watermark: Int64 = 0,
        sourceUrl: String = "peer"
    ) -> Verdict {
        guard !bytes.isEmpty else {
            return .bounced(reason: "Rejected: the peer sent an empty body", code: "EMPTY", httpStatus: 400)
        }
        guard WorkspaceCipher.isEncrypted(bytes) else {
            return .bounced(reason: "Rejected: not an APXW workspace.bin", code: "NOT_APXW", httpStatus: 400)
        }
        guard let key else {
            return .bounced(
                reason: "Rejected: this build has no workspace key, so it cannot open workspace.bin",
                code: "NO_KEY",
                httpStatus: 400
            )
        }
        let text: String
        do {
            text = try WorkspaceCipher.openBundle(bytes, key: key)
        } catch {
            return .bounced(reason: "Encrypted with a different workspace key", code: "WRONG_KEY", httpStatus: 403)
        }
        let bundle: WorkspaceBundle
        do {
            bundle = try WorkspaceBundleCodec.decodeAny(text)
        } catch {
            return .bounced(reason: "Rejected: not a workspace bundle (\(error))", code: "BAD_BUNDLE", httpStatus: 400)
        }

        switch WorkspaceAccessPolicy.evaluate(manifest: bundle.manifest, appId: appId, now: now, watermark: watermark) {
        case .granted:
            return .accepted(bundle: bundle, bytes: bytes, encrypted: true, sourceUrl: sourceUrl)
        case let .wrongDevice(expected, actual):
            let pinned = expected.joined(separator: ", ")
            return .bounced(
                reason: "Rejected: workspace is pinned to another device (your App ID: \(actual ?? "unavailable"); pinned: \(pinned))",
                code: "WRONG_DEVICE",
                httpStatus: 403
            )
        case let .expired(expiresAt):
            return .bounced(
                reason: "Rejected: workspace key expired on \(WorkspaceAccessPolicy.formatDate(expiresAt))",
                code: "EXPIRED",
                httpStatus: 410
            )
        case .unreadable:
            return .bounced(reason: "Rejected: workspace licence is unreadable", code: "UNREADABLE", httpStatus: 403)
        }
    }

    /// Installs an accepted package into `workspace_updates/<id>`.
    @discardableResult
    public static func install(
        _ verdict: Verdict,
        key: [UInt8],
        filesDir: URL,
        appId: String?,
        now: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
        watermark: Int64 = 0
    ) throws -> WorkspaceBundle {
        guard case let .accepted(bundle, bytes, _, sourceUrl) = verdict else {
            throw ShareError("only an accepted package can be installed")
        }
        let installed = try WorkspaceUpdate.store(
            container: bytes,
            key: key,
            filesDir: filesDir,
            appId: appId,
            source: sourceUrl,
            now: now,
            watermark: watermark
        )
        guard installed.id == bundle.id else {
            throw ShareError("installed bundle does not match the verified one")
        }
        return bundle
    }

    public static func sha256(_ bytes: Data) -> String { WorkspaceCipher.sha256Hex(bytes) }

    public struct ShareError: Error, CustomStringConvertible, Equatable {
        public let message: String
        public init(_ message: String) { self.message = message }
        public var description: String { message }
    }
}

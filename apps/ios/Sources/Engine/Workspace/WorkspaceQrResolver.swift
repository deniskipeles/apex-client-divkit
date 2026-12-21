import Foundation
import Contract

/// What a scanned QR / barcode turned out to be. Mirrors `engine.workspace.QrTarget`.
///
/// One scanner drives every entry point (the launcher's QR button, the workspace menu and the
/// connect sheet), so the text is classified once here instead of each caller guessing. The
/// classification is channel-neutral: a prod build recognises a `.zip` and then refuses it,
/// which is a truthful error rather than "not a workspace code".
public enum QrTarget: Sendable, Equatable {

    /// The desktop app's pairing payload — host, tenant and gateway, not a bundle.
    case pairing(DesktopPairing)

    /// A URL that points at a bundle document.
    case url(String, Kind)

    /// A bare `wskey_…`: the workspace's public key, which the gateway resolves to a bundle.
    case workspaceKey(String)

    /// A peer share QR: hotspot credentials plus the sender's signed `.bin` address.
    case peerShare(ShareQr)

    case unknown(String)

    public enum Kind: String, Sendable {
        /// `workspace.bin` — the `APXW` container.
        case bin
        /// `index.json` / `workspace.json` — a plaintext bundle document.
        case json
        /// `workspace.zip` — a folder packed as a zip.
        case zip
        /// A bare gateway root or directory: the importer appends `index.json`.
        case gateway
    }
}

/// Classifies scanned text into a `QrTarget`. Mirrors `engine.workspace.WorkspaceQrResolver`.
public enum WorkspaceQrResolver {

    public static func resolve(_ raw: String) -> QrTarget {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return .unknown(raw) }

        if let pairing = DesktopPairing.parse(text) { return .pairing(pairing) }
        if let share = ShareQr.parse(text) { return .peerShare(share) }
        if WorkspaceIdentity.isWorkspaceKey(text) { return .workspaceKey(text) }

        guard let url = WorkspaceShareLink.resolve(raw: text) else { return .unknown(raw) }
        return .url(url, kindOf(text))
    }

    /// The kind follows the path suffix the operator pointed at, before normalisation.
    public static func kindOf(_ raw: String) -> QrTarget.Kind {
        var path = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let range = path.range(of: "://") { path = String(path[range.upperBound...]) }
        for separator in ["?", "#"] {
            if let range = path.range(of: separator) { path = String(path[..<range.lowerBound]) }
        }
        let last = (path.split(separator: "/").last.map(String.init) ?? path).lowercased()
        if last.hasSuffix(".bin") { return .bin }
        if last.hasSuffix(".zip") { return .zip }
        if last.hasSuffix(".json") { return .json }
        return .gateway
    }
}

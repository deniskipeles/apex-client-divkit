import Foundation

/// Turns whatever the camera decoded into a URL the importer can fetch. Mirrors
/// `engine.workspace.WorkspaceShareLink`.
///
/// The dev-server's share QR holds the bundle document (`…/api/workspaces/<slug>/index.json`),
/// but a link copied by hand may name the workspace directory or the `share` document, so both
/// are normalised here. Returns nil when the scan was not a link at all.
public enum WorkspaceShareLink {

    public static func resolve(raw: String) -> String? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidates = ["http://", "https://"].compactMap { text.range(of: $0)?.lowerBound }
        guard let start = candidates.min() else { return nil }
        var candidate = String(text[start...])
        for separator in [" ", "\n"] {
            if let range = candidate.range(of: separator) { candidate = String(candidate[..<range.lowerBound]) }
        }
        candidate = candidate.trimmingCharacters(in: CharacterSet(charactersIn: ".,;)]\"'"))
        guard !candidate.isEmpty else { return nil }
        return normalise(candidate)
    }

    /// A directory becomes `<dir>/index.json`; a document (`.json`, `.bin`, `.zip`, `share`) is kept.
    public static func normalise(_ url: String) -> String {
        var base = url.trimmingCharacters(in: .whitespacesAndNewlines)
        while base.hasSuffix("/") { base.removeLast() }
        guard !base.isEmpty else { return base }
        let last = base.split(separator: "/").last.map(String.init) ?? base
        let lower = last.lowercased()
        let isDocument = lower == "share" || [".json", ".bin", ".zip"].contains { lower.hasSuffix($0) }
        return isDocument ? base : "\(base)/index.json"
    }
}

/// Turns whatever the operator pasted — a LAN address, a tunnel URL, or the desktop pairing QR's
/// payload — into the values the connect flow needs. Mirrors `engine.workspace.WorkspaceAddress`.
///
/// One address is enough: the scheme says which slot it belongs in, and the host is the name.
public enum WorkspaceAddress {

    /// `http://192.168.1.77:8080` → `192.168.1.77`; nil when the text holds no host.
    public static func hostOf(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        var withoutScheme = trimmed
        if let range = trimmed.range(of: "://") { withoutScheme = String(trimmed[range.upperBound...]) }
        var authority = withoutScheme
        for separator in ["/", "?", "#"] {
            if let range = authority.range(of: separator) { authority = String(authority[..<range.lowerBound]) }
        }
        var host = authority
        if let colon = authority.lastIndex(of: ":") { host = String(authority[..<colon]) }
        host = host.trimmingCharacters(in: .whitespaces)
            .trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        return host.isEmpty ? nil : host
    }

    /// The LAN slot takes plain HTTP; anything else is the public tunnel.
    public static func isLan(_ raw: String) -> Bool {
        raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("http://")
    }
}

/// The payload behind the desktop app's pairing QR. Mirrors `engine.workspace.DesktopPairing`.
///
/// Nothing here verifies anything: the gateway fetch that follows a scan is the only
/// verification, so a parsed payload is a set of addresses, not a trusted workspace.
public struct DesktopPairing: Sendable, Equatable {
    public let desktopHost: String
    public let tenantId: String
    public let lanUrl: String
    public let tunnelUrl: String
    public let gatewaySchemaUrl: String?

    public init(
        desktopHost: String,
        tenantId: String,
        lanUrl: String,
        tunnelUrl: String,
        gatewaySchemaUrl: String?
    ) {
        self.desktopHost = desktopHost
        self.tenantId = tenantId
        self.lanUrl = lanUrl
        self.tunnelUrl = tunnelUrl
        self.gatewaySchemaUrl = gatewaySchemaUrl
    }

    /// The summary the connect sheet shows after a successful scan.
    public func describe() -> String {
        var lines = [
            "desktop: \(desktopHost)",
            "tenant: \(tenantId)",
            "lan: \(lanUrl)",
        ]
        if !tunnelUrl.isEmpty { lines.append("tunnel: \(tunnelUrl)") }
        if let gatewaySchemaUrl { lines.append("schema: \(gatewaySchemaUrl)") }
        return lines.joined(separator: "\n")
    }

    public static func parse(_ raw: String) -> DesktopPairing? {
        guard let doc = JsonValue.parse(raw) else { return nil }
        guard let host = text(doc, "desktop_host"), let tenant = text(doc, "tenant_id") else { return nil }
        guard let lan = text(doc, "lan_url"), isHttpUrl(lan) else { return nil }
        // A tunnel is optional: a LAN-only pairing has no public address yet.
        let tunnel = text(doc, "tunnel_url").flatMap { isHttpUrl($0) ? $0 : nil } ?? ""
        let gateway = (text(doc, "gateway_schema_vault") ?? text(doc, "gateway_schema_url"))
            .flatMap { isHttpUrl($0) ? $0 : nil }
        return DesktopPairing(
            desktopHost: host,
            tenantId: tenant,
            lanUrl: lan,
            tunnelUrl: tunnel,
            gatewaySchemaUrl: gateway
        )
    }

    private static func text(_ doc: JsonValue, _ key: String) -> String? {
        guard let value = doc[key]?.stringOrNull else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private static func isHttpUrl(_ value: String) -> Bool {
        let lower = value.lowercased()
        return lower.hasPrefix("http://") || lower.hasPrefix("https://")
    }
}

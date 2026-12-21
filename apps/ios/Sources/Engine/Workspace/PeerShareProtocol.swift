import Foundation

/// The JSON a sender renders as a QR and a receiver scans. Mirrors `engine.share.ShareQr`.
///
/// The payload carries the sender's signed `.bin` address plus, when the sender had to start a
/// hotspot, the credentials to join it. `sec` distinguishes WPA2 from WPA3 because the join call
/// differs; an OWE network has no passphrase and is advertised as `open`.
public struct ShareQr: Sendable, Equatable {
    public let url: String
    public let sha256: String
    public let workspaceId: String
    public let title: String
    public let versionLabel: String
    public let ssid: String?
    public let psk: String?
    public let sec: String?
    /// Router-LAN address, so a failed hotspot join can fall back to the shared Wi-Fi.
    public let lanUrl: String?

    public init(
        url: String,
        sha256: String,
        workspaceId: String,
        title: String = "",
        versionLabel: String = "",
        ssid: String? = nil,
        psk: String? = nil,
        sec: String? = nil,
        lanUrl: String? = nil
    ) {
        self.url = url
        self.sha256 = sha256
        self.workspaceId = workspaceId
        self.title = title
        self.versionLabel = versionLabel
        self.ssid = ssid
        self.psk = psk
        self.sec = sec
        self.lanUrl = lanUrl
    }

    public func encode() -> String {
        var pairs: [(String, JsonValue)] = [
            ("proto", .string(PeerShareProtocol.proto)),
            ("url", .string(url)),
            ("sha256", .string(sha256)),
            ("workspaceId", .string(workspaceId)),
            ("title", .string(title)),
            ("version", .string(versionLabel)),
        ]
        if let ssid { pairs.append(("ssid", .string(ssid))) }
        if let psk { pairs.append(("psk", .string(psk))) }
        if let sec { pairs.append(("sec", .string(sec))) }
        if let lanUrl { pairs.append(("lanUrl", .string(lanUrl))) }
        return JsonValue.object(pairs).serialized
    }

    /// Requires the protocol tag: an arbitrary JSON QR is not a share code.
    public static func parse(_ text: String) -> ShareQr? {
        guard let doc = JsonValue.parse(text) else { return nil }
        guard doc["proto"]?.stringOrNull == PeerShareProtocol.proto else { return nil }
        guard let url = doc["url"]?.stringOrNull, url.lowercased().hasPrefix("http") else { return nil }
        guard let workspaceId = doc["workspaceId"]?.stringOrNull, !workspaceId.isEmpty else { return nil }
        guard let sha256 = doc["sha256"]?.stringOrNull, !sha256.isEmpty else { return nil }
        let lanUrl = doc["lanUrl"]?.stringOrNull.flatMap { $0.lowercased().hasPrefix("http") ? $0 : nil }
        return ShareQr(
            url: url,
            sha256: sha256,
            workspaceId: workspaceId,
            title: doc["title"]?.stringOrNull ?? "",
            versionLabel: doc["version"]?.stringOrNull ?? "",
            ssid: doc["ssid"]?.stringOrNull.flatMap { $0.isEmpty ? nil : $0 },
            psk: doc["psk"]?.stringOrNull.flatMap { $0.isEmpty ? nil : $0 },
            sec: (doc["sec"]?.stringOrNull ?? doc["security"]?.stringOrNull).flatMap { $0.isEmpty ? nil : $0 },
            lanUrl: lanUrl
        )
    }
}

/// What the receiver reads from `GET /share/meta` before pulling the bytes. Mirrors
/// `engine.share.ShareMeta`.
public struct ShareMeta: Sendable, Equatable {
    public let proto: String
    public let workspaceId: String
    public let title: String
    public let versionLabel: String
    public let sizeBytes: Int64
    public let sha256: String
    public let restricted: Bool

    public init(
        proto: String = PeerShareProtocol.proto,
        workspaceId: String,
        title: String,
        versionLabel: String,
        sizeBytes: Int64,
        sha256: String,
        restricted: Bool
    ) {
        self.proto = proto
        self.workspaceId = workspaceId
        self.title = title
        self.versionLabel = versionLabel
        self.sizeBytes = sizeBytes
        self.sha256 = sha256
        self.restricted = restricted
    }

    public func encode() -> String {
        JsonValue.object([
            ("proto", .string(proto)),
            ("workspaceId", .string(workspaceId)),
            ("title", .string(title)),
            ("versionLabel", .string(versionLabel)),
            ("sizeBytes", .int(sizeBytes)),
            ("sha256", .string(sha256)),
            ("restricted", .bool(restricted)),
        ]).serialized
    }

    public static func parse(_ text: String) -> ShareMeta? {
        guard let doc = JsonValue.parse(text) else { return nil }
        let size = doc["sizeBytes"]?.intOrNull
            ?? doc["sizeBytes"]?.stringOrNull.flatMap { Int64($0) }
            ?? 0
        return ShareMeta(
            proto: doc["proto"]?.stringOrNull ?? PeerShareProtocol.proto,
            workspaceId: doc["workspaceId"]?.stringOrNull ?? "",
            title: doc["title"]?.stringOrNull ?? "",
            versionLabel: doc["versionLabel"]?.stringOrNull ?? "",
            sizeBytes: size,
            sha256: doc["sha256"]?.stringOrNull ?? "",
            restricted: doc["restricted"]?.boolOrNull ?? false
        )
    }
}

/// The peer-share wire constants, shared by the QR, the meta document and the HTTP routes.
public enum PeerShareProtocol {
    public static let proto = "apex-p2p/1"
    public static let serviceType = "_apexws._tcp."
    public static let defaultPort = 8089
}

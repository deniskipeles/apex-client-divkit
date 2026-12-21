import XCTest
@testable import Engine

/// One scanner, every code shape. Mirrors Android's `WorkspaceQrResolverTest`,
/// `WorkspaceShareLinkTest` and `DesktopPairingTest`.
final class QrResolutionTests: XCTestCase {

    // MARK: - Links

    func testALinkIsExtractedFromSurroundingText() {
        XCTAssertEqual(
            WorkspaceShareLink.resolve(raw: "see https://gw.example/api/workspaces/owner-pos/index.json now"),
            "https://gw.example/api/workspaces/owner-pos/index.json"
        )
        XCTAssertEqual(
            WorkspaceShareLink.resolve(raw: "\"https://gw.example/x.zip\"."),
            "https://gw.example/x.zip"
        )
    }

    func testADirectoryGainsIndexJsonAndADocumentIsKept() {
        XCTAssertEqual(WorkspaceShareLink.normalise("https://gw.example/api/workspaces/owner-pos/"),
                     "https://gw.example/api/workspaces/owner-pos/index.json")
        XCTAssertEqual(WorkspaceShareLink.normalise("https://gw.example/api/workspaces/owner-pos/share"),
                     "https://gw.example/api/workspaces/owner-pos/share")
        XCTAssertEqual(WorkspaceShareLink.normalise("https://gw.example/w.bin"), "https://gw.example/w.bin")
        XCTAssertEqual(WorkspaceShareLink.normalise("https://gw.example/W.ZIP"), "https://gw.example/W.ZIP")
    }

    func testTextWithoutALinkResolvesToNil() {
        XCTAssertNil(WorkspaceShareLink.resolve(raw: "owner_pos"))
        XCTAssertNil(WorkspaceShareLink.resolve(raw: ""))
    }

    // MARK: - Address

    func testTheHostIsTakenWithoutItsPort() {
        XCTAssertEqual(WorkspaceAddress.hostOf("http://192.168.1.77:8080"), "192.168.1.77")
        XCTAssertEqual(WorkspaceAddress.hostOf("https://gw.example/api"), "gw.example")
        XCTAssertEqual(WorkspaceAddress.hostOf("192.168.1.5:9000/x"), "192.168.1.5")
        XCTAssertNil(WorkspaceAddress.hostOf("   "))
        XCTAssertTrue(WorkspaceAddress.isLan("http://10.0.0.2:3000"))
        XCTAssertFalse(WorkspaceAddress.isLan("https://gw.example"))
    }

    // MARK: - Desktop pairing

    private let pairingJson = """
    {
      "desktop_host": "workstation",
      "tenant_id": "owner_pos",
      "lan_url": "http://192.168.1.20:3000",
      "tunnel_url": "https://abc.trycloudflare.com",
      "gateway_schema_url": "https://gw.example/api/schema/owner_pos"
    }
    """

    func testAPairingPayloadIsParsed() throws {
        let pairing = try XCTUnwrap(DesktopPairing.parse(pairingJson))
        XCTAssertEqual(pairing.desktopHost, "workstation")
        XCTAssertEqual(pairing.tenantId, "owner_pos")
        XCTAssertEqual(pairing.lanUrl, "http://192.168.1.20:3000")
        XCTAssertEqual(pairing.tunnelUrl, "https://abc.trycloudflare.com")
        XCTAssertEqual(pairing.gatewaySchemaUrl, "https://gw.example/api/schema/owner_pos")
        XCTAssertEqual(pairing.describe().split(separator: "\n").count, 5)
    }

    func testATunnelIsOptionalAndTheLanAddressIsRequired() throws {
        let lanOnly = """
        { "desktop_host": "ws", "tenant_id": "t", "lan_url": "http://10.0.0.2:3000" }
        """
        let pairing = try XCTUnwrap(DesktopPairing.parse(lanOnly))
        XCTAssertEqual(pairing.tunnelUrl, "")
        XCTAssertNil(pairing.gatewaySchemaUrl)

        XCTAssertNil(DesktopPairing.parse(#"{ "desktop_host": "ws", "tenant_id": "t" }"#))
        XCTAssertNil(DesktopPairing.parse(#"{ "tenant_id": "t", "lan_url": "http://10.0.0.2" }"#))
        XCTAssertNil(DesktopPairing.parse(#"{ "desktop_host": "ws", "tenant_id": "t", "lan_url": "ftp://x" }"#))
    }

    // MARK: - Peer share QR

    func testAShareQrRoundTripsThroughItsJson() throws {
        let qr = ShareQr(
            url: "http://192.168.49.1:8089/share/workspace.bin",
            sha256: String(repeating: "a", count: 64),
            workspaceId: "owner_pos",
            title: "Owner POS",
            versionLabel: "v1.2.3",
            ssid: "APEX-1234",
            psk: "secret123",
            sec: "wpa2",
            lanUrl: "http://192.168.1.20:8089/share/workspace.bin"
        )
        let parsed = try XCTUnwrap(ShareQr.parse(qr.encode()))
        XCTAssertEqual(parsed, qr)
    }

    func testAShareQrNeedsTheProtocolTagAndItsCoreFields() {
        XCTAssertNil(ShareQr.parse(#"{ "url": "http://x/y.bin", "workspaceId": "a", "sha256": "b" }"#))
        XCTAssertNil(ShareQr.parse(#"{ "proto": "apex-p2p/1", "url": "ftp://x", "workspaceId": "a", "sha256": "b" }"#))
        XCTAssertNil(ShareQr.parse(#"{ "proto": "apex-p2p/1", "url": "http://x/y.bin", "sha256": "b" }"#))
        XCTAssertNil(ShareQr.parse("not json"))
    }

    func testShareMetaCarriesTheSendersNumbers() throws {
        let meta = ShareMeta(
            workspaceId: "owner_pos",
            title: "Owner POS",
            versionLabel: "v9",
            sizeBytes: 2048,
            sha256: "abc",
            restricted: true
        )
        let parsed = try XCTUnwrap(ShareMeta.parse(meta.encode()))
        XCTAssertEqual(parsed, meta)
    }

    // MARK: - Classification

    func testEveryCodeShapeIsClassified() {
        if case let .pairing(pairing) = WorkspaceQrResolver.resolve(pairingJson) {
            XCTAssertEqual(pairing.tenantId, "owner_pos")
        } else {
            XCTFail("pairing payload not recognised")
        }

        let qr = ShareQr(url: "http://192.168.49.1:8089/share/workspace.bin", sha256: "a", workspaceId: "w")
        if case .peerShare = WorkspaceQrResolver.resolve(qr.encode()) {} else {
            XCTFail("peer share not recognised")
        }

        if case let .workspaceKey(key) = WorkspaceQrResolver.resolve("wskey_0123456789abcdef0123456789abcdef") {
            XCTAssertEqual(key, "wskey_0123456789abcdef0123456789abcdef")
        } else {
            XCTFail("workspace key not recognised")
        }

        guard case let .url(url, kind) = WorkspaceQrResolver.resolve("https://gw.example/api/workspaces/owner-pos/index.json") else {
            return XCTFail("document url not recognised")
        }
        XCTAssertEqual(url, "https://gw.example/api/workspaces/owner-pos/index.json")
        XCTAssertEqual(kind, .json)

        guard case let .url(gateway, gatewayKind) = WorkspaceQrResolver.resolve("https://gw.example/api/workspaces") else {
            return XCTFail("gateway root not recognised")
        }
        XCTAssertEqual(gateway, "https://gw.example/api/workspaces/index.json")
        XCTAssertEqual(gatewayKind, .gateway)

        if case .unknown = WorkspaceQrResolver.resolve("hello") {} else {
            XCTFail("plain text should be unknown")
        }
    }

    func testTheKindFollowsTheRawPathSuffix() {
        XCTAssertEqual(WorkspaceQrResolver.kindOf("https://x/a/workspace.bin"), .bin)
        XCTAssertEqual(WorkspaceQrResolver.kindOf("https://x/a/b.zip"), .zip)
        XCTAssertEqual(WorkspaceQrResolver.kindOf("https://x/a/index.json?v=2"), .json)
        XCTAssertEqual(WorkspaceQrResolver.kindOf("https://x/a/"), .gateway)
    }
}

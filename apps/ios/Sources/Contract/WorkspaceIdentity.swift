import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/// The three identifiers a workspace carries, derived rather than stored.
///
/// Mirrors `engine/crypto/WorkspaceIdentity.kt` and
/// `apps/dev-server/server/utils/workspaceIdentity.ts`. All three are HMAC-SHA256 over a fixed
/// message with a domain-separation prefix, so the handset, the gateway and CI derive the same
/// bytes from the same inputs:
///
/// ```
/// app id        HMAC(key = appKey, msg = "app-id:v1:" + deviceId)   → app_<32 hex>
/// workspace id  HMAC(key = appId,  msg = "client-id:v1:" + uid)     → workspace://<32 hex>
/// workspace key HMAC(key = appKey, msg = "ws-key:v1:" + uid)        → wskey_<32 hex>
/// ```
///
/// The workspace key is public — it is printed, shared and scanned — so it identifies a
/// workspace without authorising anything. The app key is the secret, and a blank one fails
/// closed instead of deriving ids every install would share.
/// `packages/contract/fixtures/identity/workspace-identity.json` pins the vectors.
public enum WorkspaceIdentity {

    public static let appIdPrefix = "app_"
    public static let workspaceIdPrefix = "workspace://"
    public static let workspaceKeyPrefix = "wskey_"

    private static let workspaceKeyPattern = try! NSRegularExpression(
        pattern: "^wskey_[0-9a-f]{16,64}$",
        options: [.caseInsensitive]
    )

    public static func appId(deviceId: String, appKey: String) -> String? {
        guard !deviceId.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        guard let digest = hmacHex(key: appKey, message: "app-id:v1:\(deviceId)") else { return nil }
        return appIdPrefix + String(digest.prefix(32))
    }

    public static func clientId(appId: String, workspaceUid: String) -> String? {
        guard !appId.trimmingCharacters(in: .whitespaces).isEmpty,
              !workspaceUid.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        guard let digest = hmacHex(key: appId, message: "client-id:v1:\(workspaceUid)") else { return nil }
        return workspaceIdPrefix + String(digest.prefix(32))
    }

    public static func workspaceKey(workspaceUid: String, appKey: String) -> String? {
        guard !workspaceUid.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        guard let digest = hmacHex(key: appKey, message: "ws-key:v1:\(workspaceUid)") else { return nil }
        return workspaceKeyPrefix + String(digest.prefix(32))
    }

    public static func isWorkspaceKey(_ text: String) -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let range = NSRange(trimmed.startIndex..<trimmed.endIndex, in: trimmed)
        return workspaceKeyPattern.firstMatch(in: trimmed, options: [], range: range) != nil
    }

    private static func hmacHex(key: String, message: String) -> String? {
        guard !key.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        let mac = HMAC<SHA256>.authenticationCode(
            for: Data(message.utf8),
            using: SymmetricKey(data: Data(key.utf8))
        )
        return mac.map { String(format: "%02x", $0) }.joined()
    }
}

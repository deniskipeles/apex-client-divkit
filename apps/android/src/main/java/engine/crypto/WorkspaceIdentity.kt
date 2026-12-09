package engine.crypto

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * The three identifiers a workspace carries, derived rather than stored.
 *
 * All three are HMAC-SHA256 over a fixed message with a domain-separation prefix, so the same
 * inputs always produce the same bytes on the handset, in the dev-server and in CI:
 *
 * ```
 * app id        HMAC(key = appKey, msg = "app-id:v1:" + deviceId)   → app_<32 hex>
 * workspace id  HMAC(key = appId,  msg = "client-id:v1:" + uid)     → workspace://<32 hex>
 * workspace key HMAC(key = appKey, msg = "ws-key:v1:" + uid)        → wskey_<32 hex>
 * ```
 *
 * The workspace key is public — it is printed, shared and scanned — so it is not a secret: it
 * identifies a workspace, it does not authorise anything. The app key is the secret, and a
 * blank one fails closed instead of deriving ids every install would share.
 *
 * This file is pure Kotlin (JCA only) so the derivation is unit-testable on a plain JVM; the
 * gateway mirror is `apps/dev-server/server/utils/workspaceIdentity.ts`.
 */
object WorkspaceIdentity {

    const val APP_ID_PREFIX = "app_"
    const val WORKSPACE_ID_PREFIX = "workspace://"
    const val WORKSPACE_KEY_PREFIX = "wskey_"

    private val WORKSPACE_KEY_PATTERN = Regex("^wskey_[0-9a-f]{16,64}$", RegexOption.IGNORE_CASE)

    /** `app_<32 hex>` for this install, or null when either input is blank. */
    fun appId(deviceId: String, appKey: String): String? {
        if (deviceId.isBlank()) return null
        val digest = hmacHex(appKey, "app-id:v1:$deviceId") ?: return null
        return APP_ID_PREFIX + digest.take(32)
    }

    /** `workspace://<32 hex>` — the public client id of [workspaceUid] under [appIdValue]. */
    fun clientId(appIdValue: String, workspaceUid: String): String? {
        if (appIdValue.isBlank() || workspaceUid.isBlank()) return null
        val digest = hmacHex(appIdValue, "client-id:v1:$workspaceUid") ?: return null
        return WORKSPACE_ID_PREFIX + digest.take(32)
    }

    /** `wskey_<32 hex>` — the shareable workspace key of [workspaceUid]. */
    fun workspaceKey(workspaceUid: String, appKey: String): String? {
        if (workspaceUid.isBlank()) return null
        val digest = hmacHex(appKey, "ws-key:v1:$workspaceUid") ?: return null
        return WORKSPACE_KEY_PREFIX + digest.take(32)
    }

    fun isWorkspaceKey(text: String): Boolean = WORKSPACE_KEY_PATTERN.matches(text.trim())

    private fun hmacHex(key: String, message: String): String? {
        if (key.isBlank()) return null
        return runCatching {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(key.toByteArray(Charsets.UTF_8), "HmacSHA256"))
            mac.doFinal(message.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
        }.getOrNull()
    }
}

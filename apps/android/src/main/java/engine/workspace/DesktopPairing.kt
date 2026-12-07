package engine.workspace

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * The payload behind the desktop app's pairing QR.
 *
 * Connect-workspace used to fill these fields from a hard-coded preset and toast that the QR was
 * "verified" — nothing had been scanned and nothing had been verified. The sheet now scans a real
 * code and hands the text to [parse]; the gateway fetch that follows is the only verification.
 */
data class DesktopPairing(
    val desktopHost: String,
    val tenantId: String,
    val lanUrl: String,
    val tunnelUrl: String,
    val gatewaySchemaUrl: String?,
) {
    /** The summary the connect sheet shows after a successful scan. */
    fun describe(): String = buildString {
        append("desktop: ").append(desktopHost).append('\n')
        append("tenant: ").append(tenantId).append('\n')
        append("lan: ").append(lanUrl)
        if (tunnelUrl.isNotEmpty()) append('\n').append("tunnel: ").append(tunnelUrl)
        gatewaySchemaUrl?.let { append('\n').append("schema: ").append(it) }
    }

    companion object {
        fun parse(raw: String): DesktopPairing? {
            val obj = runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return null
            val host = obj.text("desktop_host") ?: return null
            val tenant = obj.text("tenant_id") ?: return null
            val lan = obj.text("lan_url")?.takeIf(::isHttpUrl) ?: return null
            // A tunnel is optional: a LAN-only pairing has no public address yet.
            val tunnel = obj.text("tunnel_url")?.takeIf(::isHttpUrl).orEmpty()
            val gateway = (obj.text("gateway_schema_vault") ?: obj.text("gateway_schema_url"))
                ?.takeIf(::isHttpUrl)
            return DesktopPairing(host, tenant, lan, tunnel, gateway)
        }

        private fun JsonObject.text(key: String): String? {
            val value = this[key]?.jsonPrimitive?.contentOrNull ?: return null
            return value.trim().ifBlank { null }
        }

        private fun isHttpUrl(value: String): Boolean =
            value.startsWith("http://", ignoreCase = true) || value.startsWith("https://", ignoreCase = true)
    }
}

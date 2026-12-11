package engine.workspace

import android.content.Context
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneOffset

/** What a workspace's `access` block says about this install, right now. */
sealed class WorkspaceAccessStatus {

    /** No licence block, or a licence that still holds. [expiresAt] is null when permanent. */
    data class Granted(val expiresAt: Long? = null) : WorkspaceAccessStatus()

    data class Expired(val expiresAt: Long) : WorkspaceAccessStatus()

    /** `pinnedAppIds` is non-empty and does not contain this install's app id. */
    data class WrongDevice(val expected: List<String>, val actual: String?) : WorkspaceAccessStatus()

    data class Unreadable(val reason: String) : WorkspaceAccessStatus()
}

/**
 * Offline licence check for the `access` block in `workspace.json`.
 *
 * A workspace is data, so its licence is data too: the gateway stamps `issuedAt`/`ttlDays`/
 * `pinnedAppIds` into the manifest, the handset evaluates it with no network, and a bundle
 * without an `access` block stays open and permanent (every workspace shipped before this
 * existed). Expiry is compared against a monotonic watermark, so moving the device clock
 * backwards cannot revive an expired key.
 */
object WorkspaceAccessPolicy {

    private const val PREFS = "apex_workspace_access"
    private const val KEY_WATERMARK = "clock_watermark"

    fun evaluate(
        manifest: JsonObject,
        appId: String?,
        now: Long = System.currentTimeMillis(),
        watermark: Long = 0L
    ): WorkspaceAccessStatus {
        val access = manifest["access"] as? JsonObject
            ?: return WorkspaceAccessStatus.Granted()

        val pinned = (access["pinnedAppIds"] as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            ?.filter { it.isNotBlank() }
            .orEmpty()
        if (pinned.isNotEmpty() && (appId.isNullOrBlank() || pinned.none { it.equals(appId, ignoreCase = true) })) {
            return WorkspaceAccessStatus.WrongDevice(pinned, appId)
        }

        val expiresAt = expiry(access) ?: return WorkspaceAccessStatus.Granted()
        val effectiveNow = maxOf(now, watermark)
        return if (effectiveNow >= expiresAt) {
            WorkspaceAccessStatus.Expired(expiresAt)
        } else {
            WorkspaceAccessStatus.Granted(expiresAt)
        }
    }

    /** Absolute expiry from `expiresAt`, else `issuedAt + ttlDays|ttlHours`; null = never. */
    fun expiry(access: JsonObject): Long? {
        parseInstant(access["expiresAt"])?.let { return it }
        val issuedAt = parseInstant(access["issuedAt"]) ?: return null
        val days = (access["ttlDays"] as? JsonPrimitive)?.intOrNull ?: 0
        val hours = (access["ttlHours"] as? JsonPrimitive)?.intOrNull ?: 0
        return when {
            days > 0 -> issuedAt + days * 86_400_000L
            hours > 0 -> issuedAt + hours * 3_600_000L
            else -> null
        }
    }

    /** Epoch milliseconds or an ISO-8601 instant (`2026-01-31T00:00:00Z`, `2026-01-31`). */
    fun parseInstant(element: JsonElement?): Long? {
        val text = (element as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() }
            ?: return null
        text.toLongOrNull()?.let { return if (it < 100_000_000_000L) it * 1000 else it }
        return runCatching { Instant.parse(text).toEpochMilli() }.getOrNull()
            ?: runCatching { OffsetDateTime.parse(text).toInstant().toEpochMilli() }.getOrNull()
            ?: runCatching {
                LocalDate.parse(text).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli()
            }.getOrNull()
    }

    /**
     * The newest wall-clock time this install has ever seen, updated in place.
     *
     * A licence is compared against this rather than the raw clock: clearing the date or
     * rolling it back leaves the watermark where it was, so an expired workspace stays expired.
     */
    fun watermark(context: Context, now: Long = System.currentTimeMillis()): Long {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stored = prefs.getLong(KEY_WATERMARK, 0L)
        val effective = maxOf(stored, now)
        if (effective != stored) prefs.edit().putLong(KEY_WATERMARK, effective).apply()
        return effective
    }

    /** One-line human summary used by the access page and the launcher badge. */
    fun describe(status: WorkspaceAccessStatus): String = when (status) {
        is WorkspaceAccessStatus.Granted ->
            status.expiresAt?.let { "Valid until ${formatDate(it)}" } ?: "Permanent licence"
        is WorkspaceAccessStatus.Expired -> "Expired ${formatDate(status.expiresAt)}"
        is WorkspaceAccessStatus.WrongDevice -> "Not licensed for this device"
        is WorkspaceAccessStatus.Unreadable -> "Licence unreadable"
    }

    fun formatDate(epochMillis: Long): String =
        runCatching {
            java.time.Instant.ofEpochMilli(epochMillis)
                .atZone(java.time.ZoneOffset.UTC)
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd"))
        }.getOrDefault(epochMillis.toString())
}

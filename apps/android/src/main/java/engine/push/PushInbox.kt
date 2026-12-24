package engine.push

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Alerts a background component drained while no ViewModel was alive.
 *
 * The FCM service and the realtime engine run in the same process but outside the UI, so they
 * hand what they receive here; the ViewModel merges the inbox into `NotificationCenter` on the
 * next resume. It is persisted because a `SYNC_PENDING` poke often arrives with the app closed,
 * and the gateway deletes the queue on read — losing the drained items would lose the alert.
 */
object PushInbox {

    private const val PREFS_NAME = "apex_push_inbox"
    private const val KEY_ITEMS = "items"

    private val _pending = MutableStateFlow<List<PushAlert>>(emptyList())
    val pending: StateFlow<List<PushAlert>> = _pending

    fun install(context: Context) {
        val appContext = context.applicationContext
        val stored = read(appContext)
        if (stored.isNotEmpty()) _pending.value = stored
    }

    fun offer(context: Context, alerts: List<PushAlert>) {
        if (alerts.isEmpty()) return
        val merged = (_pending.value + alerts)
            .distinctBy { it.id }
            .takeLast(MAX_ITEMS)
        _pending.value = merged
        write(context.applicationContext, merged)
    }

    /** Hands the pending alerts over and clears the inbox. */
    fun take(context: Context): List<PushAlert> {
        val items = _pending.value
        _pending.value = emptyList()
        write(context.applicationContext, emptyList())
        return items
    }

    private fun read(context: Context): List<PushAlert> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_ITEMS, null) ?: return emptyList()
        return runCatching {
            Json.parseToJsonElement(raw).let { element ->
                (element as? JsonArray)?.mapNotNull { entry ->
                    val item = entry.jsonObject
                    fun text(key: String) = item[key]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val id = text("id")
                    if (id.isBlank()) null else PushAlert(
                        id = id,
                        workspaceKey = text("workspaceKey"),
                        event = text("event"),
                        title = text("title"),
                        body = text("body"),
                        route = text("route").ifBlank { null },
                        section = text("section").ifBlank { null },
                        queuedAt = text("queuedAt").toLongOrNull() ?: 0L,
                    )
                }
            }
        }.getOrNull().orEmpty()
    }

    private fun write(context: Context, alerts: List<PushAlert>) {
        val payload = buildJsonArray {
            alerts.forEach { alert ->
                add(buildJsonObject {
                    put("id", alert.id)
                    put("workspaceKey", alert.workspaceKey)
                    put("event", alert.event)
                    put("title", alert.title)
                    put("body", alert.body)
                    alert.route?.let { put("route", it) }
                    alert.section?.let { put("section", it) }
                    put("queuedAt", alert.queuedAt)
                })
            }
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putString(KEY_ITEMS, payload.toString()).apply()
    }

    private const val MAX_ITEMS = 50

    /** Clears both the in-memory inbox and the stored copy (used by tests and Reset). */
    fun clear(context: Context) {
        _pending.value = emptyList()
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().remove(KEY_ITEMS).apply()
    }
}

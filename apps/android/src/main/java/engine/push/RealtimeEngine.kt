package engine.push

import com.example.enginehost.WorkspacePermissionStore
import com.example.enginehost.WorkspaceToolPermissions
import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.sse.SSE
import io.ktor.client.plugins.sse.sseSession
import io.ktor.client.request.header
import io.ktor.sse.ServerSentEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.concurrent.ConcurrentHashMap

/**
 * The process-wide gateway stream, one SSE subscription per workspace channel.
 *
 * This is not `tools://realtime`: that tool owns a channel a *card* opened, on a URL the card
 * supplied. This engine owns the gateway connection every installed workspace shares, so an
 * alert arrives without a card asking for it.
 *
 * The channel name is the workspace's public `wskey_…` — the gateway broadcasts with
 * `$realtime.send(origin, event, data)` and `origin` is what registration sent. The connection
 * carries `x-device-id`, which is what ApexKit's `watch-conn-open` hook reads to mark the
 * install online; that presence flag is what decides realtime delivery versus the offline queue.
 *
 * Subscribing is not the operator's choice any more — the channel opens for every workspace that
 * has a key — but delivery still is: each event is checked against the workspace's
 * `Background Alerts & Push` switch before it reaches the inbox.
 */
class RealtimeEngine(
    private val appIdProvider: () -> String?,
    private val permissions: (tenantId: String) -> WorkspaceToolPermissions,
    private val onAlert: (tenantId: String, alert: PushAlert) -> Unit,
    private val client: HttpClient = defaultClient(),
    private val endpoint: () -> String = { GatewayConfig.sseUrl },
) {

    private val scope = CoroutineScope(SupervisorJob())
    private val subscriptions = ConcurrentHashMap<String, Job>()

    /** Channels currently subscribed, for the diagnostics sheet. */
    val activeChannels: Set<String> get() = subscriptions.keys

    /**
     * Subscribes every workspace that has a key and stops the ones that no longer do.
     *
     * Called on resume and after a workspace is opened or removed; the diff means a workspace
     * that went away closes exactly that channel. Whether an event is *delivered* is decided per
     * event in [handle], against the alerts switch.
     */
    fun sync(workspaces: List<Pair<String, String>>) {
        val appId = appIdProvider() ?: return stop()
        val wanted = workspaces
            .filter { (_, key) -> key.isNotBlank() }
            .associate { (tenantId, key) -> key to tenantId }

        subscriptions.keys.filter { it !in wanted }.forEach { channel ->
            subscriptions.remove(channel)?.cancel()
        }
        wanted.forEach { (channel, tenantId) ->
            if (subscriptions.containsKey(channel)) return@forEach
            val job = scope.launch { subscribe(channel, tenantId, appId) }
            subscriptions[channel] = job
        }
    }

    fun stop() {
        subscriptions.values.forEach { it.cancel() }
        subscriptions.clear()
    }

    fun shutdown() {
        stop()
        scope.cancel()
    }

    private suspend fun subscribe(channel: String, tenantId: String, appId: String) {
        var backoffMs = 1_000L
        while (currentCoroutineContext().isActive) {
            try {
                val url = endpoint() + "?channel=" + encode(channel)
                val session = client.sseSession(url) {
                    header(GatewayConfig.DEVICE_HEADER, appId)
                }
                try {
                    backoffMs = 1_000L
                    session.incoming.collect { event -> handle(channel, tenantId, event) }
                } finally {
                    runCatching { session.cancel() }
                }
            } catch (_: Throwable) {
                // A dropped stream is normal (network change, server restart); the loop heals it.
            }
            if (!currentCoroutineContext().isActive) return
            delay(backoffMs)
            backoffMs = (backoffMs * 2).coerceAtMost(MAX_BACKOFF_MS)
        }
    }

    private fun handle(channel: String, tenantId: String, event: ServerSentEvent) {
        val alert = decode(channel, event) ?: return
        if (!permissions(tenantId).backgroundAlertsPush) return
        onAlert(tenantId, alert)
    }

    companion object {

        private const val MAX_BACKOFF_MS = 60_000L

        fun defaultClient(): HttpClient = HttpClient(CIO) {
            install(SSE)
            install(HttpTimeout) {
                // The stream is long-lived; only the handshake may time out.
                requestTimeoutMillis = 15_000
                connectTimeoutMillis = 15_000
                // The stream stays open by design; a socket timeout would kill it every idle gap.
                socketTimeoutMillis = Long.MAX_VALUE
            }
        }

        /**
         * One SSE frame → an inbox alert, or null when it carries nothing showable.
         *
         * The gateway sends `{clientId, appId, payload, notification}`; a bare payload is still
         * accepted so a workspace can broadcast its own events.
         */
        fun decode(channel: String, event: ServerSentEvent): PushAlert? {
            val raw = event.data?.takeIf { it.isNotBlank() } ?: return null
            val body = runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull() ?: return null
            val notification = runCatching { body["notification"]?.jsonObject }.getOrNull()
            fun notice(key: String) = notification?.get(key)?.jsonPrimitive?.contentOrNull.orEmpty()
            val name = event.event?.takeIf { it.isNotBlank() && it != "message" }
                ?: body["event"]?.jsonPrimitive?.contentOrNull
                ?: "EVENT"
            val title = notice("title").ifBlank { name }
            val text = notice("body").ifBlank {
                body["payload"]?.toString().orEmpty()
            }
            return PushAlert(
                id = "rt_${channel}_${event.id ?: name}_${text.hashCode()}",
                workspaceKey = channel,
                event = name,
                title = title,
                body = text,
                route = notice("route").ifBlank { null },
                section = notice("section").ifBlank { null },
                queuedAt = System.currentTimeMillis(),
            )
        }

        /** `wskey_…` is URL-safe, but a workspace key is data: encode rather than assume. */
        fun encode(value: String): String = buildString {
            for (char in value) {
                if (char.isLetterOrDigit() || char in "-_.~") append(char)
                else append('%').append(char.code.toString(16).uppercase().padStart(2, '0'))
            }
        }

        /** Reads a workspace's switches from disk for the engine's default wiring. */
        fun storeReader(store: WorkspacePermissionStore, fallback: (String) -> WorkspaceToolPermissions) =
            { tenantId: String -> store.load(tenantId, fallback(tenantId)) }
    }
}
